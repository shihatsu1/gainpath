import Foundation
import UIKit
import WebKit

/// Handles all JS -> native bridge messages after verifying the main frame and `gainpath://app` origin.
@MainActor
final class BridgeHandler: NSObject, WKScriptMessageHandlerWithReply {
    static let handlerNames = ["gpShare", "gpHaptics", "gpWakeLock", "gpNotify", "gpBackup", "gpHealth", "gpWatch", "gpReset"]

    private weak var presenter: UIViewController?
    private let presentationCoordinator: PresentationCoordinator
    private let backupStore: BackupStore
    private let healthStore: HealthStore
    private let healthBodyStore: HealthBodyStore
    private let watchLink: WatchLink
    private let notifications: NotificationManager
    private var saveGeneration: UInt64 = 0
    private var preparingShare = false

    private struct ShareFileInput: Sendable {
        let base64: String
        let name: String
    }

    private struct PreparedShare: Sendable {
        let urls: [URL]
        let tempDir: URL?
        let error: String?
    }

    init(
        presenter: UIViewController,
        presentationCoordinator: PresentationCoordinator,
        backupStore: BackupStore = BackupStore(),
        healthStore: HealthStore = HealthStore(),
        healthBodyStore: HealthBodyStore = HealthBodyStore(),
        watchLink: WatchLink = .shared,
        notifications: NotificationManager = .shared
    ) {
        self.presenter = presenter
        self.presentationCoordinator = presentationCoordinator
        self.backupStore = backupStore
        self.healthStore = healthStore
        self.healthBodyStore = healthBodyStore
        self.watchLink = watchLink
        self.notifications = notifications
        super.init()
    }

    func retryPendingEraseOnLaunch() {
        Task {
            await backupStore.retryPendingEraseIfNeeded()
        }
    }

    func flushHealthQueue() {
        Task {
            await healthStore.flush()
            await healthBodyStore.flush()
            await healthBodyStore.startObserversIfEnabled()
        }
    }

    func registerBodyObserverCallback(_ cb: @escaping @Sendable () -> Void) {
        Task {
            await healthBodyStore.registerObserverCallback(cb)
        }
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard isTrusted(message) else {
            replyHandler(nil, "Untrusted message origin")
            return
        }

        let body = message.body as? [String: Any] ?? [:]

        switch message.name {
        case "gpShare":
            handleShare(body: body, replyHandler: replyHandler)
        case "gpHaptics":
            handleHaptics(body: body)
            replyHandler(["ok": true], nil)
        case "gpWakeLock":
            let enabled = body["enabled"] as? Bool ?? false
            UIApplication.shared.isIdleTimerDisabled = enabled
            replyHandler(["ok": true], nil)
        case "gpNotify":
            handleNotify(body: body, replyHandler: replyHandler)
        case "gpBackup":
            handleBackup(body: body, replyHandler: replyHandler)
        case "gpHealth":
            handleHealth(body: body, replyHandler: replyHandler)
        case "gpWatch":
            handleWatch(body: body, replyHandler: replyHandler)
        case "gpReset":
            handleReset(replyHandler: replyHandler)
        default:
            replyHandler(nil, "Unknown handler")
        }
    }

    // MARK: - Origin check

    private func isTrusted(_ message: WKScriptMessage) -> Bool {
        guard message.frameInfo.isMainFrame else { return false }
        let origin = message.frameInfo.securityOrigin
        if origin.protocol.lowercased() == "gainpath" && origin.host.lowercased() == "app" {
            return true
        }
        if let url = message.frameInfo.request.url {
            return url.scheme?.lowercased() == "gainpath" && url.host?.lowercased() == "app"
        }
        return false
    }

    // MARK: - Share sheet

    private func handleShare(
        body: [String: Any],
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        // Duplicate share requests while one is preparing, open, or queued answer "cancelled".
        if preparingShare || presentationCoordinator.hasActiveOrQueuedShare {
            replyHandler(["cancelled": true], nil)
            return
        }

        guard presenter != nil else {
            replyHandler(["cancelled": true], nil)
            return
        }

        let fileInputs: [ShareFileInput] = (body["files"] as? [[String: Any]] ?? []).compactMap { file in
            guard let b64 = file["data"] as? String else { return nil }
            let rawName = file["name"] as? String ?? "gainpath-export.bin"
            return ShareFileInput(base64: b64, name: rawName)
        }
        let text = body["text"] as? String
        let title = body["title"] as? String
        let urlStr = body["url"] as? String

        preparingShare = true
        Task { @MainActor [weak self] in
            guard let self else {
                replyHandler(["cancelled": true], nil)
                return
            }
            let prepared = await Self.prepareShareFilesOffMain(fileInputs)
            self.preparingShare = false

            if let err = prepared.error {
                if let dir = prepared.tempDir { try? FileManager.default.removeItem(at: dir) }
                replyHandler(["error": err], nil)
                return
            }

            var items: [Any] = prepared.urls
            if let text, !text.isEmpty {
                items.append(text)
            } else if let title, !title.isEmpty, items.isEmpty {
                items.append(title)
            }
            if let urlStr, let url = URL(string: urlStr) {
                items.append(url)
            }

            guard !items.isEmpty else {
                if let dir = prepared.tempDir { try? FileManager.default.removeItem(at: dir) }
                replyHandler(["error": "Nothing to share"], nil)
                return
            }

            let capturedTempDir = prepared.tempDir
            let cleanup: @Sendable () -> Void = {
                if let dir = capturedTempDir {
                    try? FileManager.default.removeItem(at: dir)
                }
            }

            let replyState = ShareReplyState(cleanup: cleanup, replyHandler: replyHandler)

            self.presentationCoordinator.enqueue(
                isShare: true,
                present: { target, finishQueue in
                    let activity = UIActivityViewController(activityItems: items, applicationActivities: nil)
                    if let popover = activity.popoverPresentationController {
                        popover.sourceView = target.view
                        popover.sourceRect = CGRect(
                            x: target.view.bounds.midX,
                            y: target.view.bounds.midY,
                            width: 0,
                            height: 0
                        )
                        popover.permittedArrowDirections = []
                    }

                    activity.completionWithItemsHandler = { _, completed, _, error in
                        let errorMessage = error?.localizedDescription
                        Task { @MainActor in
                            if let errorMessage {
                                replyState.send(["error": errorMessage])
                            } else if completed {
                                replyState.send(["ok": true])
                            } else {
                                replyState.send(["cancelled": true])
                            }
                            finishQueue()
                        }
                    }

                    target.present(activity, animated: true)
                    return activity
                },
                cancel: {
                    replyState.send(["cancelled": true])
                }
            )
        }
    }

    private nonisolated static func prepareShareFilesOffMain(_ inputs: [ShareFileInput]) async -> PreparedShare {
        guard !inputs.isEmpty else {
            return PreparedShare(urls: [], tempDir: nil, error: nil)
        }
        return await Task.detached(priority: .userInitiated) {
            let dir = FileManager.default.temporaryDirectory
                .appendingPathComponent("gainpath-share-\(UUID().uuidString)", isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                var urls: [URL] = []
                for file in inputs {
                    guard let data = Data(base64Encoded: file.base64) else {
                        continue
                    }
                    let safeName = sanitizeFilename(file.name)
                    let fileURL = dir.appendingPathComponent(safeName)
                    try data.write(to: fileURL, options: [.atomic])
                    urls.append(fileURL)
                }
                return PreparedShare(urls: urls, tempDir: dir, error: nil)
            } catch {
                try? FileManager.default.removeItem(at: dir)
                return PreparedShare(urls: [], tempDir: nil, error: "Could not prepare file for sharing")
            }
        }.value
    }

    private nonisolated static func sanitizeFilename(_ name: String) -> String {
        let base = URL(fileURLWithPath: name).lastPathComponent
        let cleaned = base
            .components(separatedBy: CharacterSet(charactersIn: "/\\:*?\"<>|\n\r\t"))
            .joined(separator: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.isEmpty || cleaned == "." || cleaned == ".." {
            return "gainpath-export.bin"
        }
        return cleaned
    }

    // MARK: - Haptics

    private func handleHaptics(body: [String: Any]) {
        let pattern = body["pattern"] as? [Any] ?? []
        let firstMs = pattern.first.flatMap { ($0 as? NSNumber)?.doubleValue } ?? 0
        if firstMs <= 0 { return }
        if firstMs >= 200 {
            let gen = UINotificationFeedbackGenerator()
            gen.notificationOccurred(.warning)
        } else {
            let style: UIImpactFeedbackGenerator.FeedbackStyle = firstMs >= 100 ? .medium : .light
            let gen = UIImpactFeedbackGenerator(style: style)
            gen.impactOccurred()
        }
    }

    // MARK: - Rest notifications

    private func handleNotify(
        body: [String: Any],
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        let action = body["action"] as? String ?? ""
        if action == "status" {
            notifications.getAuthorizationStatus { status in
                Task { @MainActor in
                    replyHandler(["status": status], nil)
                }
            }
        } else if action == "requestPermission" {
            notifications.requestAuthorization { granted in
                Task { @MainActor in
                    replyHandler(["granted": granted], nil)
                }
            }
        } else if action == "schedule",
           let at = (body["at"] as? NSNumber)?.doubleValue {
            let title = body["title"] as? String ?? "Rest over, back to work"
            let text = body["body"] as? String ?? "Your rest timer is done."
            let sound = body["sound"] as? Bool ?? false
            notifications.scheduleRest(at: at, title: title, body: text, sound: sound)
            replyHandler(["ok": true], nil)
        } else if action == "cancel" {
            notifications.cancelRest()
            replyHandler(["ok": true], nil)
        } else if action == "scheduleHold",
           let at = (body["at"] as? NSNumber)?.doubleValue {
            let title = body["title"] as? String ?? "Hold finished"
            let text = body["body"] as? String ?? "Your timed hold is done."
            let sound = body["sound"] as? Bool ?? false
            notifications.scheduleHold(at: at, title: title, body: text, sound: sound)
            replyHandler(["ok": true], nil)
        } else if action == "cancelHold" {
            notifications.cancelHold()
            replyHandler(["ok": true], nil)
        } else {
            replyHandler(["ok": false], nil)
        }
    }

    // MARK: - Automatic backups

    private func handleBackup(
        body: [String: Any],
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        let action = body["action"] as? String ?? ""
        if action == "save", let json = body["json"] as? String {
            let gen = saveGeneration
            let keepPrevious = body["keepPrevious"] as? Bool ?? false
            let store = backupStore
            Task { @MainActor [weak self] in
                guard let self, gen == self.saveGeneration else {
                    replyHandler(["ok": false], nil)
                    return
                }
                let ok = await store.save(json: json, expectedGeneration: gen, keepPrevious: keepPrevious)
                replyHandler(["ok": ok], nil)
            }
        } else if action == "getLatest" {
            let store = backupStore
            Task { @MainActor in
                if let json = await store.readLatest() {
                    replyHandler(["json": json], nil)
                } else {
                    replyHandler(["json": NSNull()], nil)
                }
            }
        } else if action == "getRecovery" {
            let store = backupStore
            Task { @MainActor in
                if let payload = await store.readRecovery() {
                    var res: [String: Any] = [
                        "json": payload.json,
                        "workouts": payload.workouts,
                        "date": payload.date,
                        "fileName": payload.fileName
                    ]
                    if let larger = payload.larger {
                        res["larger"] = [
                            "json": larger.json,
                            "workouts": larger.workouts,
                            "date": larger.date,
                            "fileName": larger.fileName
                        ]
                    }
                    replyHandler(res, nil)
                } else {
                    replyHandler(["json": NSNull(), "workouts": 0, "date": "", "fileName": ""], nil)
                }
            }
        } else {
            replyHandler(["ok": false], nil)
        }
    }

    // MARK: - Apple Health (write-only)

    private func handleHealth(
        body: [String: Any],
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        let action = body["action"] as? String ?? ""
        let store = healthStore
        if action == "status" {
            let enabledPref = body["enabled"] as? Bool
            Task { @MainActor in
                if let enabledPref {
                    await store.setSavingEnabled(enabledPref)
                }
                let st = await store.status()
                let reply: [String: Any] = [
                    "status": st.status,
                    "pending": st.pending,
                    "lastError": st.lastError.map { $0 as Any } ?? NSNull()
                ]
                replyHandler(reply, nil)
            }
        } else if action == "request" {
            let enableSaving = (body["enableSaving"] as? Bool) ?? (body["enabled"] as? Bool) ?? false
            Task { @MainActor in
                let st = await store.requestAuthorization(enableSaving: enableSaving)
                let reply: [String: Any] = [
                    "status": st.status,
                    "pending": st.pending,
                    "lastError": st.lastError.map { $0 as Any } ?? NSNull()
                ]
                replyHandler(reply, nil)
            }
        } else if action == "save" {
            guard let cid = (body["cid"] as? NSNumber)?.doubleValue,
                  let start = (body["start"] as? NSNumber)?.doubleValue,
                  let end = (body["end"] as? NSNumber)?.doubleValue else {
                replyHandler(["ok": false, "reason": "invalid"], nil)
                return
            }
            let kcal = (body["kcal"] as? NSNumber)?.doubleValue
            Task { @MainActor in
                let res = await store.enqueue(cid: cid, start: start, end: end, kcal: kcal)
                let reply: [String: Any] = [
                    "ok": res.ok,
                    "reason": res.reason.map { $0 as Any } ?? NSNull()
                ]
                replyHandler(reply, nil)
            }
        } else if action == "metrics" {
            guard let start = (body["start"] as? NSNumber)?.doubleValue,
                  let end = (body["end"] as? NSNumber)?.doubleValue else {
                replyHandler(["kcal": NSNull(), "hrAvg": NSNull(), "hrMax": NSNull()], nil)
                return
            }
            Task { @MainActor in
                let m = await store.metrics(start: start, end: end)
                let reply: [String: Any] = [
                    "kcal": m.kcal.map { $0 as Any } ?? NSNull(),
                    "hrAvg": m.hrAvg.map { $0 as Any } ?? NSNull(),
                    "hrMax": m.hrMax.map { $0 as Any } ?? NSNull()
                ]
                replyHandler(reply, nil)
            }
        } else if action == "disable" {
            Task { @MainActor in
                let res = await store.disable()
                let reply: [String: Any] = [
                    "ok": res.ok,
                    "status": res.status.status,
                    "pending": res.status.pending,
                    "lastError": res.status.lastError.map { $0 as Any } ?? NSNull()
                ]
                replyHandler(reply, nil)
            }
        } else if action == "bodyStatus" {
            let bodyStore = healthBodyStore
            Task { @MainActor in
                let st = await bodyStore.status()
                replyHandler([
                    "status": st.status,
                    "enabled": st.enabled,
                    "writeDenied": st.writeDenied,
                    "pending": st.pending,
                    "lastError": st.lastError.map { $0 as Any } ?? NSNull()
                ], nil)
            }
        } else if action == "bodyRequest" {
            let bodyStore = healthBodyStore
            Task { @MainActor in
                let st = await bodyStore.requestAuthorization()
                replyHandler([
                    "status": st.status,
                    "enabled": st.enabled,
                    "writeDenied": st.writeDenied,
                    "pending": st.pending,
                    "lastError": st.lastError.map { $0 as Any } ?? NSNull()
                ], nil)
            }
        } else if action == "bodySetEnabled" {
            let enabled = body["enabled"] as? Bool ?? false
            let bodyStore = healthBodyStore
            Task { @MainActor in
                let st = await bodyStore.setEnabled(enabled)
                replyHandler([
                    "ok": true,
                    "status": st.status,
                    "enabled": st.enabled,
                    "writeDenied": st.writeDenied,
                    "pending": st.pending,
                    "lastError": st.lastError.map { $0 as Any } ?? NSNull()
                ], nil)
            }
        } else if action == "bodyPull" {
            let anchors = (body["anchors"] as? [String: String]) ?? [:]
            let rescan = body["rescan"] as? Bool ?? false
            let bodyStore = healthBodyStore
            Task { @MainActor in
                let p = await bodyStore.pull(clientAnchors: anchors, rescan: rescan)
                let mapSample: (HealthBodyCore.BodySample) -> [String: Any] = { s in
                    [
                        "type": s.type,
                        "field": s.field,
                        "dk": s.dk,
                        "value": s.value,
                        "at": s.at,
                        "uuid": s.uuid
                    ]
                }
                let ownDel = p.ownDeletedKeys.map { ["field": $0.field, "dk": $0.dk, "uuid": $0.uuid] }
                replyHandler([
                    "ok": p.ok,
                    "status": p.status,
                    "writeDenied": p.writeDenied,
                    "emptyRead": p.emptyRead,
                    "pending": p.pending,
                    "updates": p.updates.map(mapSample),
                    "ownSamples": p.ownSamples.map(mapSample),
                    "deletedUuids": p.deletedUuids,
                    "ownDeletedKeys": ownDel,
                    "nextAnchors": p.nextAnchors
                ], nil)
            }
        } else if action == "bodyDay" {
            let raw = (body["items"] as? [[String: Any]]) ?? []
            let reqs: [HealthBodyStore.DayRequest] = raw.compactMap { d in
                guard let field = d["field"] as? String,
                      let dk = d["dk"] as? String else { return nil }
                return HealthBodyStore.DayRequest(field: field, dk: dk)
            }
            let bodyStore = healthBodyStore
            Task { @MainActor in
                let res = await bodyStore.newestForeign(for: reqs)
                let mapSample: (HealthBodyCore.BodySample) -> [String: Any] = { s in
                    [
                        "type": s.type,
                        "field": s.field,
                        "dk": s.dk,
                        "value": s.value,
                        "at": s.at,
                        "uuid": s.uuid
                    ]
                }
                replyHandler([
                    "ok": res.ok,
                    "replacements": res.samples.map(mapSample)
                ], nil)
            }
        } else if action == "bodyAckAnchors" {
            let anchors = (body["anchors"] as? [String: String]) ?? [:]
            let removeOwnUuids = (body["removeOwnUuids"] as? [String]) ?? []
            let bodyStore = healthBodyStore
            Task { @MainActor in
                let ok = await bodyStore.ackAnchors(anchors, removeOwnUuids: removeOwnUuids)
                replyHandler(["ok": ok], nil)
            }
        } else if action == "bodyPush" {
            let raw = (body["items"] as? [[String: Any]]) ?? []
            let items: [HealthBodyStore.PushItem] = raw.compactMap { d in
                guard let type = d["type"] as? String,
                      let field = d["field"] as? String,
                      let dk = d["dk"] as? String,
                      let val = (d["value"] as? NSNumber)?.doubleValue,
                      let at = (d["at"] as? NSNumber)?.doubleValue,
                      let syncId = d["syncId"] as? String else { return nil }
                let ver = (d["ver"] as? NSNumber)?.doubleValue ?? 1
                let isCalc = d["isCalc"] as? Bool
                return HealthBodyStore.PushItem(type: type, field: field, dk: dk, value: val, at: at, ver: ver, syncId: syncId, isCalc: isCalc)
            }
            let bodyStore = healthBodyStore
            Task { @MainActor in
                await bodyStore.enqueueUpserts(items)
                replyHandler(["ok": true], nil)
            }
        } else if action == "bodyDelete" {
            let raw = (body["items"] as? [[String: Any]]) ?? []
            let items: [HealthBodyStore.DeleteItem] = raw.compactMap { d in
                guard let type = d["type"] as? String,
                      let field = d["field"] as? String,
                      let dk = d["dk"] as? String,
                      let syncId = d["syncId"] as? String else { return nil }
                return HealthBodyStore.DeleteItem(type: type, field: field, dk: dk, syncId: syncId)
            }
            let bodyStore = healthBodyStore
            Task { @MainActor in
                await bodyStore.enqueueDeletes(items)
                replyHandler(["ok": true], nil)
            }
        } else {
            replyHandler(["ok": false, "reason": "unknownAction"], nil)
        }
    }

    // MARK: - Apple Watch

    private func handleWatch(
        body: [String: Any],
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        let action = body["action"] as? String ?? ""
        let watch = watchLink
        switch action {
        case "state":
            guard let state = body["state"] as? [String: Any] else {
                replyHandler(["ok": false, "reason": "invalid"], nil)
                return
            }
            Task { @MainActor in
                let result = await watch.pushState(state)
                replyHandler(["ok": result != .failed], nil)
            }
        case "ended":
            let wid = body["wid"] as? String ?? ""
            let how = body["how"] as? String ?? "saved"
            Task { @MainActor in
                let result = await watch.pushEnded(wid: wid, how: how)
                replyHandler(["ok": result != .failed], nil)
            }
        case "pull":
            Task { @MainActor in
                let cmds = await watch.pullCommands()
                replyHandler(["cmds": cmds], nil)
            }
        case "done":
            let ids = body["ids"] as? [String] ?? []
            Task { @MainActor in
                let ok = await watch.removeCommands(ids: ids)
                replyHandler(["ok": ok], nil)
            }
        case "start":
            watch.startWatchApp()
            replyHandler(["ok": true], nil)
        case "status":
            replyHandler(watch.status(), nil)
        default:
            replyHandler(["ok": false, "reason": "unknownAction"], nil)
        }
    }

    // MARK: - Reset

    private func handleReset(
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        saveGeneration &+= 1
        let resetGen = saveGeneration
        notifications.cancelAll()
        UIApplication.shared.isIdleTimerDisabled = false
        let store = backupStore
        let health = healthStore
        let healthBody = healthBodyStore
        let watch = watchLink
        Task { @MainActor in
            let backupResult = await store.eraseAll(minGeneration: resetGen)
            let healthResult = await health.eraseAll()
            let bodyResult = await healthBody.eraseAll()
            let watchResult = await watch.eraseInbox()
            if backupResult.ok && healthResult.ok && bodyResult.ok && watchResult.ok {
                let resetOk = await watch.pushReset()
                if resetOk {
                    replyHandler(["ok": true], nil)
                } else {
                    replyHandler(["ok": false, "error": "Could not save watch reset state"], nil)
                }
            } else {
                let msg = backupResult.error ?? healthResult.error ?? bodyResult.error ?? watchResult.error ?? "Erase failed"
                replyHandler(["ok": false, "error": msg], nil)
            }
        }
    }
}

/// Ensures share completion runs cleanup and replies exactly once on the main actor.
@MainActor
private final class ShareReplyState {
    private var finished = false
    private let cleanup: @Sendable () -> Void
    private let replyHandler: @MainActor @Sendable (Any?, String?) -> Void

    init(
        cleanup: @escaping @Sendable () -> Void,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        self.cleanup = cleanup
        self.replyHandler = replyHandler
    }

    func send(_ reply: Any?) {
        guard !finished else { return }
        finished = true
        cleanup()
        replyHandler(reply, nil)
    }
}

/// Weak proxy to avoid WKUserContentController retaining the controller/handler.
final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandlerWithReply {
    weak var delegate: (any WKScriptMessageHandlerWithReply)?

    init(delegate: any WKScriptMessageHandlerWithReply) {
        self.delegate = delegate
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard let delegate else {
            replyHandler(nil, "Handler unavailable")
            return
        }
        delegate.userContentController(userContentController, didReceive: message, replyHandler: replyHandler)
    }
}
