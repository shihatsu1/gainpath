import Foundation
import HealthKit
import WatchConnectivity

/// Native iPhone <-> Apple Watch transport.
/// Activated at app launch so `sendMessage` commands are persisted to `WatchInboxCore`
/// even while the screen is locked and no web view exists.
@MainActor
final class WatchLink: NSObject {
    static let shared = WatchLink()

    enum PublishResult: String, Sendable {
        case queued
        case deferred
        case failed
    }

    private let inbox: WatchInboxCore
    private var wakeHandler: (@MainActor () -> Void)?
    private var activated = false
    private var latestStateData: Data?
    private var latestStateWid: String?
    private var lastEnded: [String: String]?
    private var latestEnvelope: [String: Any]?
    private var needsPublish = false
    private var publishRetryTask: Task<Void, Never>?
    private var publishRetryAttempt = 0
    private static let publishBackoffSec: [Double] = [5, 15, 30]

    private override init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = appSupport.appendingPathComponent("GainPath", isDirectory: true)
        self.inbox = WatchInboxCore(baseDirectory: dir)
        super.init()
    }

    func activate() {
        guard !activated else { return }
        activated = true
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    func registerWakeHandler(_ handler: (@MainActor () -> Void)?) {
        self.wakeHandler = handler
    }

    func status() -> [String: Any] {
        guard WCSession.isSupported() else {
            return ["supported": false, "paired": false, "installed": false]
        }
        let session = WCSession.default
        return [
            "supported": true,
            "paired": session.isPaired,
            "installed": session.isWatchAppInstalled
        ]
    }

    /// Sends current workout state wrapped in the ordered envelope
    /// `{seq, gen, state: Data?, ended: {wid, how}?}`.
    func pushState(_ state: [String: Any]) async -> PublishResult {
        guard WCSession.isSupported(),
              let data = try? JSONSerialization.data(withJSONObject: state, options: []) else {
            return .failed
        }
        latestStateData = data
        latestStateWid = state["wid"] as? String
        let (seq, gen) = await inbox.nextSeqAndGen()
        var payload: [String: Any] = [
            "seq": NSNumber(value: seq),
            "gen": NSNumber(value: gen),
            "state": data
        ]
        if let lastEnded {
            payload["ended"] = lastEnded
        }
        latestEnvelope = payload
        return publishLatestEnvelope()
    }

    @discardableResult
    func pushEnded(wid: String, how: String) async -> PublishResult {
        guard WCSession.isSupported() else { return .failed }
        let ended = ["wid": wid, "how": how]
        lastEnded = ended
        if !wid.isEmpty && latestStateWid == wid {
            latestStateData = nil
            latestStateWid = nil
        }
        let (seq, gen) = await inbox.nextSeqAndGen()
        var payload: [String: Any] = [
            "seq": NSNumber(value: seq),
            "gen": NSNumber(value: gen),
            "ended": ended
        ]
        if let latestStateData {
            payload["state"] = latestStateData
        }
        latestEnvelope = payload
        return publishLatestEnvelope()
    }

    func pushReset() async -> Bool {
        latestStateData = nil
        latestStateWid = nil
        lastEnded = nil
        let (seq, gen, ok) = await inbox.advanceGenForReset()
        if WCSession.isSupported() {
            let payload: [String: Any] = [
                "seq": NSNumber(value: seq),
                "gen": NSNumber(value: gen)
            ]
            latestEnvelope = payload
            _ = publishLatestEnvelope()
        }
        return ok
    }

    @discardableResult
    fileprivate func publishLatestEnvelope() -> PublishResult {
        guard WCSession.isSupported(), let payload = latestEnvelope else {
            needsPublish = false
            return .failed
        }
        let session = WCSession.default
        guard session.activationState == .activated else {
            needsPublish = true
            return .deferred
        }
        var contextOk = false
        do {
            try session.updateApplicationContext(payload)
            contextOk = true
            needsPublish = false
            publishRetryAttempt = 0
            publishRetryTask?.cancel()
            publishRetryTask = nil
        } catch {
            needsPublish = true
            schedulePublishRetry()
        }
        if session.isReachable {
            session.sendMessage(
                payload,
                replyHandler: nil,
                errorHandler: { [weak self] _ in
                    Task { @MainActor in
                        guard let self else { return }
                        self.needsPublish = true
                        self.schedulePublishRetry()
                    }
                }
            )
        }
        return contextOk ? .queued : .failed
    }

    private func schedulePublishRetry() {
        guard needsPublish, publishRetryTask == nil else { return }
        let idx = min(publishRetryAttempt, Self.publishBackoffSec.count - 1)
        let delay = Self.publishBackoffSec[idx]
        publishRetryAttempt += 1
        publishRetryTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled, let self else { return }
            self.publishRetryTask = nil
            guard self.needsPublish else { return }
            _ = self.publishLatestEnvelope()
        }
    }

    func startWatchApp() {
        guard HKHealthStore.isHealthDataAvailable() else { return }
        let config = HKWorkoutConfiguration()
        config.activityType = .traditionalStrengthTraining
        config.locationType = .indoor
        let store = HKHealthStore()
        store.startWatchApp(with: config, completion: { _, _ in })
    }

    func pullCommands() async -> [[String: Any]] {
        let entries = await inbox.list()
        var out: [[String: Any]] = []
        out.reserveCapacity(entries.count)
        for entry in entries {
            guard let data = entry.json.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data, options: []),
                  let dict = obj as? [String: Any] else {
                continue
            }
            out.append(dict)
        }
        return out
    }

    func removeCommands(ids: [String]) async -> Bool {
        await inbox.remove(ids: ids)
    }

    func eraseInbox() async -> WatchInboxCore.EraseResult {
        await inbox.eraseAll()
    }

    fileprivate func persistIncoming(id: String, json: String, gen: Int64) async -> (ok: Bool, dropped: Bool) {
        let result = await inbox.append(id: id, json: json, gen: gen)
        switch result {
        case .appended, .duplicate:
            wakeHandler?()
            return (true, false)
        case .dropped:
            return (true, true)
        case .full, .writeFailed:
            return (false, false)
        }
    }

    fileprivate func handleNudge(gen: Int64) async -> Bool {
        let curGen = await inbox.currentGen()
        if gen < curGen {
            return true // dropped
        }
        wakeHandler?()
        return false
    }

    fileprivate nonisolated static func int64Value(_ raw: Any?) -> Int64? {
        if let v = raw as? Int64 { return v }
        if let v = raw as? Int { return Int64(v) }
        if let v = raw as? NSNumber { return v.int64Value }
        if let v = raw as? Double, v.isFinite { return Int64(v) }
        return nil
    }
}

private final class WatchReplyBox: @unchecked Sendable {
    private let handler: ([String: Any]) -> Void

    init(_ handler: @escaping ([String: Any]) -> Void) {
        self.handler = handler
    }

    func reply(ok: Bool, dropped: Bool = false) {
        if dropped {
            handler(["ok": ok, "dropped": true])
        } else {
            handler(["ok": ok])
        }
    }
}

extension WatchLink: WCSessionDelegate {
    nonisolated func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        guard activationState == .activated else { return }
        Task { @MainActor in
            WatchLink.shared.publishLatestEnvelope()
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { return }
        Task { @MainActor in
            WatchLink.shared.publishLatestEnvelope()
        }
    }

    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        let cmdGen = WatchLink.int64Value(message["gen"]) ?? 0
        if let kind = message["kind"] as? String, kind == "nudge" {
            Task { @MainActor [weak self] in
                guard let self else { return }
                _ = await self.handleNudge(gen: cmdGen)
            }
            return
        }
        guard let id = message["id"] as? String,
              !id.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: message, options: []),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        Task { @MainActor [weak self] in
            guard let self else { return }
            _ = await self.persistIncoming(id: id, json: json, gen: cmdGen)
        }
    }

    nonisolated func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        let box = WatchReplyBox(replyHandler)
        let cmdGen = WatchLink.int64Value(message["gen"]) ?? 0
        if let kind = message["kind"] as? String, kind == "nudge" {
            Task { @MainActor [weak self] in
                guard let self else {
                    box.reply(ok: false)
                    return
                }
                let dropped = await self.handleNudge(gen: cmdGen)
                box.reply(ok: true, dropped: dropped)
            }
            return
        }
        guard let id = message["id"] as? String,
              !id.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: message, options: []),
              let json = String(data: data, encoding: .utf8) else {
            box.reply(ok: false)
            return
        }
        Task { @MainActor [weak self] in
            guard let self else {
                box.reply(ok: false)
                return
            }
            let res = await self.persistIncoming(id: id, json: json, gen: cmdGen)
            box.reply(ok: res.ok, dropped: res.dropped)
        }
    }
}
