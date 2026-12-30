import Foundation
import HealthKit
import WatchConnectivity
#if canImport(UIKit)
import UIKit
#endif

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

    struct WatchLiveRequest: Sendable {
        let kind: String
        let dayId: String?
        let reqId: String?
        let atMs: Double?
    }

    private let inbox: WatchInboxCore
    private let linkLog: WatchLinkLog
    private var wakeHandler: (@MainActor () -> Void)?
    private var liveHandler: (@MainActor (WatchLiveRequest) async -> Data?)?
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
        self.linkLog = WatchLinkLog(baseDirectory: dir)
        super.init()
    }

    private func logEvent(_ event: String, details: String = "") {
        let log = self.linkLog
        Task { await log.record(event, details: details) }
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

    func registerLiveHandler(_ handler: (@MainActor (WatchLiveRequest) async -> Data?)?) {
        self.liveHandler = handler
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
        let contextSent = contextOk
        if session.isReachable {
            session.sendMessage(
                payload,
                replyHandler: nil,
                // WatchConnectivity calls this on a background queue: without @Sendable it
                // inherits the main actor from this class and Swift stops the app.
                errorHandler: { @Sendable [weak self] error in
                    let nsErr = error as NSError
                    Task { @MainActor in
                        guard let self else { return }
                        self.logEvent("env_err", details: "domain=\(nsErr.domain) code=\(nsErr.code) ctx=\(contextSent)")
                        // The context already carries this envelope, so a failed live message needs no retry.
                        guard !contextSent else { return }
                        self.needsPublish = true
                        self.schedulePublishRetry()
                    }
                }
            )
        }
        if let seq = payload["seq"], let gen = payload["gen"] {
            logEvent("env", details: "seq=\(seq) gen=\(gen) ctx=\(contextOk)")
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
        store.startWatchApp(with: config, completion: { @Sendable _, _ in })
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
        let res = await inbox.eraseAll()
        await linkLog.erase()
        return res
    }

    fileprivate func persistIncoming(
        id: String,
        n: Int?,
        kind: String?,
        json: String,
        gen: Int64,
        wakeNow: Bool = true
    ) async -> (ok: Bool, dropped: Bool) {
        let result = await inbox.append(id: id, json: json, gen: gen)
        let nPart = n.map { "n=\($0)" } ?? "n=-"
        let kPart = kind.map { "kind=\($0)" } ?? "kind=-"
        logEvent("append", details: "\(nPart) \(kPart) res=\(result)")
        switch result {
        case .appended, .duplicate:
            if wakeNow {
                wakeHandler?()
            }
            return (true, false)
        case .dropped:
            return (true, true)
        case .full, .writeFailed:
            return (false, false)
        }
    }

    /// The watch's whole waiting list, read off the delegate queue into Sendable values.
    fileprivate struct ContextBatch: Sendable {
        let gen: Int64
        let items: [(id: String, json: String, gen: Int64?)]
    }

    fileprivate nonisolated static func readContext(_ context: [String: Any]) -> ContextBatch? {
        guard let rawCmds = context["cmds"] as? [Any], !rawCmds.isEmpty else { return nil }
        let ctxGen = int64Value(context["gen"]) ?? 0
        var items: [(id: String, json: String, gen: Int64?)] = []
        for raw in rawCmds {
            let data = (raw as? Data) ?? (raw as? String)?.data(using: .utf8)
            // Stop at a command that cannot be read: storing a later one would make the page skip this one.
            guard let data,
                  let obj = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any],
                  let id = obj["id"] as? String, !id.isEmpty,
                  let json = String(data: data, encoding: .utf8) else { break }
            items.append((id: id, json: json, gen: int64Value(obj["gen"]) ?? ctxGen))
        }
        return items.isEmpty ? nil : ContextBatch(gen: ctxGen, items: items)
    }

    fileprivate func ingestApplicationContext(_ batch: ContextBatch) async {
        guard batch.gen >= (await inbox.currentGen()) else {
            logEvent("ctx_recv", details: "count=\(batch.items.count) dropped=old_gen")
            return
        }
        let res = await inbox.appendBatch(batch.items)
        logEvent("ctx_recv", details: "count=\(batch.items.count) appended=\(res.appended) stopped=\(res.stopped)")
        if res.appended > 0 {
            wakeHandler?()
        }
    }

    fileprivate func triggerWake() {
        wakeHandler?()
    }

    fileprivate func handleNudge(gen: Int64, wakeNow: Bool = true) async -> Bool {
        let curGen = await inbox.currentGen()
        if gen < curGen {
            logEvent("nudge", details: "dropped=old_gen")
            return true // dropped
        }
        logEvent("nudge", details: "gen=\(gen)")
        _ = publishLatestEnvelope()
        if wakeNow {
            wakeHandler?()
        }
        return false
    }

    fileprivate func handleLiveRequest(_ req: WatchLiveRequest) async -> [String: Any] {
        #if canImport(UIKit)
        guard UIApplication.shared.applicationState == .active else {
            logEvent("live", details: "kind=\(req.kind) res=closed")
            return ["ok": false, "why": "closed"]
        }
        #endif
        if req.kind == "startDay" {
            guard let dayId = req.dayId, !dayId.isEmpty,
                  let reqId = req.reqId, !reqId.isEmpty else {
                logEvent("live", details: "kind=startDay res=invalid")
                return ["ok": false, "why": "invalid"]
            }
            if let atMs = req.atMs, atMs.isFinite, (Date().timeIntervalSince1970 * 1000.0 - atMs) > 10_000 {
                logEvent("live", details: "kind=startDay res=stale")
                return ["ok": false, "why": "stale"]
            }
        }
        guard let liveHandler else {
            logEvent("live", details: "kind=\(req.kind) res=no_handler")
            return ["ok": false, "why": "closed"]
        }
        guard let data = await liveHandler(req),
              let obj = try? JSONSerialization.jsonObject(with: data, options: []),
              let dict = obj as? [String: Any] else {
            logEvent("live", details: "kind=\(req.kind) res=no_reply")
            return ["ok": false, "why": "closed"]
        }
        let ok = (dict["ok"] as? Bool) == true
        logEvent("live", details: "kind=\(req.kind) ok=\(ok)")
        return dict
    }

    fileprivate nonisolated static func doubleValue(_ raw: Any?) -> Double? {
        if let v = raw as? Double, v.isFinite { return v }
        if let v = raw as? Int { return Double(v) }
        if let v = raw as? Int64 { return Double(v) }
        if let v = raw as? NSNumber {
            let d = v.doubleValue
            return d.isFinite ? d : nil
        }
        return nil
    }

    fileprivate nonisolated static func int64Value(_ raw: Any?) -> Int64? {
        if let v = raw as? Int64 { return v }
        if let v = raw as? Int { return Int64(v) }
        if let v = raw as? NSNumber { return v.int64Value }
        if let v = raw as? Double, v.isFinite { return Int64(v) }
        return nil
    }

    fileprivate nonisolated static func intValue(_ raw: Any?) -> Int? {
        if let v = raw as? Int { return v }
        if let v = raw as? Int64 { return Int(v) }
        if let v = raw as? NSNumber { return v.intValue }
        if let v = raw as? Double, v.isFinite { return Int(v) }
        return nil
    }
}

#if canImport(UIKit)
private final class WatchBgTask: @unchecked Sendable {
    private let lock = NSLock()
    private var id: UIBackgroundTaskIdentifier = .invalid

    @MainActor
    init(name: String) {
        let taskId = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            self?.end()
        }
        lock.lock()
        id = taskId
        lock.unlock()
    }

    func end() {
        lock.lock()
        guard id != .invalid else {
            lock.unlock()
            return
        }
        let finishing = id
        id = .invalid
        lock.unlock()
        Task { @MainActor in
            UIApplication.shared.endBackgroundTask(finishing)
        }
    }

    deinit {
        end()
    }
}
#endif

private final class WatchReplyBox: @unchecked Sendable {
    private let lock = NSLock()
    private var replied = false
    private let handler: ([String: Any]) -> Void

    init(_ handler: @escaping ([String: Any]) -> Void) {
        self.handler = handler
    }

    func send(_ payload: [String: Any]) {
        lock.lock()
        guard !replied else {
            lock.unlock()
            return
        }
        replied = true
        lock.unlock()
        handler(payload)
    }

    func reply(ok: Bool, dropped: Bool = false) {
        if dropped {
            send(["ok": ok, "dropped": true])
        } else {
            send(["ok": ok])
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
        let batch = WatchLink.readContext(session.receivedApplicationContext)
        Task { @MainActor in
            if let batch {
                await WatchLink.shared.ingestApplicationContext(batch)
            }
            WatchLink.shared.publishLatestEnvelope()
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        let reachable = session.isReachable
        Task { @MainActor in
            WatchLink.shared.logEvent("reach", details: "reachable=\(reachable)")
            if reachable {
                WatchLink.shared.publishLatestEnvelope()
            }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let batch = WatchLink.readContext(applicationContext) else { return }
        Task { @MainActor in
            await WatchLink.shared.ingestApplicationContext(batch)
        }
    }

    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        let cmdGen = WatchLink.int64Value(message["gen"]) ?? 0
        let cmdN = WatchLink.intValue(message["n"])
        let cmdKind = message["kind"] as? String
        if cmdKind == "nudge" {
            Task { @MainActor [weak self] in
                guard let self else { return }
                _ = await self.handleNudge(gen: cmdGen)
            }
            return
        }
        if cmdKind == "days" || cmdKind == "startDay" {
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
            _ = await self.persistIncoming(id: id, n: cmdN, kind: cmdKind, json: json, gen: cmdGen)
        }
    }

    nonisolated func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        let box = WatchReplyBox(replyHandler)
        let cmdGen = WatchLink.int64Value(message["gen"]) ?? 0
        let cmdN = WatchLink.intValue(message["n"])
        let cmdKind = message["kind"] as? String
        if cmdKind == "nudge" {
            Task { @MainActor [weak self] in
                #if canImport(UIKit)
                let bgTask = WatchBgTask(name: "GainPathWatchNudge")
                defer { bgTask.end() }
                #endif
                guard let self else {
                    box.reply(ok: false)
                    return
                }
                let dropped = await self.handleNudge(gen: cmdGen, wakeNow: false)
                box.reply(ok: true, dropped: dropped)
                if !dropped {
                    self.triggerWake()
                }
            }
            return
        }
        if cmdKind == "days" || cmdKind == "startDay" {
            let dayId = message["dayId"] as? String
            let reqId = message["reqId"] as? String
            let atMs = WatchLink.doubleValue(message["at"])
            let req = WatchLink.WatchLiveRequest(
                kind: cmdKind!,
                dayId: dayId,
                reqId: reqId,
                atMs: atMs
            )
            Task { @MainActor [weak self] in
                guard let self else {
                    box.send(["ok": false, "why": "closed"])
                    return
                }
                let reply = await self.handleLiveRequest(req)
                box.send(reply)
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
            #if canImport(UIKit)
            let bgTask = WatchBgTask(name: "GainPathWatchCmd")
            defer { bgTask.end() }
            #endif
            guard let self else {
                box.reply(ok: false)
                return
            }
            // Reply immediately after the command is persisted, BEFORE waking the web page.
            let res = await self.persistIncoming(id: id, n: cmdN, kind: cmdKind, json: json, gen: cmdGen, wakeNow: false)
            box.reply(ok: res.ok, dropped: res.dropped)
            if res.ok && !res.dropped {
                self.triggerWake()
            }
        }
    }
}
