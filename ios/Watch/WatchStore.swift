import Combine
import Foundation
import HealthKit
import WatchConnectivity
import WatchKit

/// Main view model driving the watch UI, WCSession delivery, and rest haptics.
@MainActor
final class WatchStore: NSObject, ObservableObject {
    static let shared = WatchStore()

    @Published private(set) var screen: WatchFlow.Screen = .waiting
    @Published private(set) var viewState: WatchState = WatchState()
    @Published private(set) var pendingCount: Int = 0
    @Published private(set) var unsupportedVersion: Bool = false
    @Published private(set) var isConfirmedSaved: Bool = false
    @Published private(set) var holdTimer: WatchHoldTimer?
    @Published private(set) var saveError: String?
    @Published private(set) var saveErrorCount: Int = 0
    @Published private(set) var isSavingHold: Bool = false
    @Published private(set) var startPhase: WatchStartMachine.Phase = .loading
    @Published private(set) var startStrings: [String: String] = [:]
    @Published private(set) var controlsReturnTick: Int = 0

    var effectiveHoldTimer: WatchHoldTimer? {
        WatchFlow.effectiveHold(local: holdTimer, viewState: viewState)
    }

    let workout = WatchWorkoutManager()

    private let outbox = WatchOutbox()
    private let linkLog: WatchLinkLog
    private let sendFlags = WatchSendFlags()
    private var sender: WatchOutboxSender?
    private var startMachine: WatchStartMachine?
    private var src: String = ""
    private var gen: Int64 = 0
    private var rawState: WatchState?
    private var overlayCommands: [WatchCommand] = []
    private var confirmedWid: String?
    private var endedWid: String?
    private var endedHow: String?
    private var dismissedEndedWid: String?
    private var finishedDismissTask: Task<Void, Never>?
    private var isAppActive = true
    private var lastContextKey: String = ""
    private var activated = false
    private var loadTask: Task<Void, Never>?
    private var loadState: WatchFlow.LoadState = .unknown
    private var recoveryTask: Task<Void, Never>?
    private var recoveryBaseline: WatchFlow.RecoveryBaseline?
    private var pendingRestEditCount = 0
    private var actionChain: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?
    private var nudgeTask: Task<Void, Never>?
    private var noStateTimeoutTask: Task<Void, Never>?
    private var restHapticTask: Task<Void, Never>?
    private var scheduledRestKey: WatchFlow.RestKey?
    private var holdCountdownTask: Task<Void, Never>?
    private var scheduledHoldKey: String?
    private var autoStopFailedKey: String?
    private var autoStopRetryTask: Task<Void, Never>?
    private var autoStopDisplayHold: WatchHoldTimer?
    private var trackedRest: WatchFlow.TrackedRest?
    private var lastAlertedRest: WatchFlow.RestKey?
    private var workoutSub: AnyCancellable?

    private override init() {
        self.linkLog = WatchLinkLog(baseDirectory: outbox.directoryURL)
        super.init()
        sendFlags.setRetryAllowed(isAppActive || workout.isSessionRunning)
        workoutSub = workout.objectWillChange.sink { [weak self] _ in
            guard let self else { return }
            self.sendFlags.setRetryAllowed(self.isAppActive || self.workout.isSessionRunning)
            self.objectWillChange.send()
        }
        let outboxRef = self.outbox
        let logRef = self.linkLog
        let flagsRef = self.sendFlags
        self.sender = WatchOutboxSender(
            timeoutNs: WatchOutboxSender.defaultTimeoutNs,
            peekFirst: {
                await outboxRef.peekFirst()
            },
            isReachable: {
                WCSession.isSupported()
                    && WCSession.default.activationState == .activated
                    && WCSession.default.isReachable
            },
            isRetryAllowed: {
                flagsRef.retryAllowed()
            },
            transport: { cmd, onResult in
                guard WCSession.isSupported(), WCSession.default.activationState == .activated else {
                    onResult(false)
                    return
                }
                Task { await logRef.record("send", details: "n=\(cmd.n) kind=\(cmd.kind)") }
                WCSession.default.sendMessage(
                    cmd.toDictionary(),
                    replyHandler: { @Sendable reply in
                        let ok = (reply["ok"] as? Bool) == true
                        Task { await logRef.record("reply", details: "n=\(cmd.n) kind=\(cmd.kind) ok=\(ok)") }
                        onResult(ok)
                    },
                    errorHandler: { @Sendable error in
                        let nsErr = error as NSError
                        Task { await logRef.record("err", details: "n=\(cmd.n) kind=\(cmd.kind) domain=\(nsErr.domain) code=\(nsErr.code)") }
                        onResult(false)
                    }
                )
            },
            markDelivered: { cmd in
                let res = await outboxRef.markDelivered(id: cmd.id)
                switch res {
                case .removed(let remaining):
                    await MainActor.run { [weak self] in
                        guard let self else { return }
                        self.pendingCount = remaining
                        self.publishOutboxContext(force: true)
                    }
                    return true
                case .writeFailed(let remaining):
                    await MainActor.run { [weak self] in
                        guard let self else { return }
                        self.pendingCount = remaining
                        self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                        self.saveErrorCount += 1
                    }
                    return false
                }
            },
            onAttemptFinished: { cmd, outcome in
                switch outcome {
                case .timedOut:
                    await logRef.record("timeout", details: "n=\(cmd.n) kind=\(cmd.kind)")
                    await MainActor.run { [weak self] in
                        self?.publishOutboxContext(force: true)
                    }
                case .failed:
                    await MainActor.run { [weak self] in
                        self?.publishOutboxContext(force: true)
                    }
                case .delivered:
                    break
                }
            },
            onBackoffScheduled: { delaySec in
                await logRef.record("backoff", details: "delay=\(Int(delaySec))s")
            }
        )
        self.startMachine = WatchStartMachine(
            send: { req, onReply in
                WatchStore.sendLiveRequest(req, log: logRef, onReply: onReply)
            },
            onPhaseChange: { [weak self] phase in
                await MainActor.run {
                    guard let self else { return }
                    self.startPhase = phase
                    switch phase {
                    case .list(_, let str):
                        if !str.isEmpty { self.startStrings = str }
                    case .refused(_, let str):
                        if !str.isEmpty { self.startStrings = str }
                    default:
                        break
                    }
                }
            }
        )
    }

    private nonisolated static func parseLiveReply(for req: WatchStartMachine.Request, dict: [String: Any]) -> WatchStartResponse {
        guard let ok = dict["ok"] as? Bool else {
            return .closed
        }
        if !ok {
            if let why = dict["why"] as? String, !why.isEmpty {
                return .refused(why: why)
            }
            return .closed
        }
        switch req {
        case .days:
            guard let rawDays = dict["days"] as? [[String: Any]] else {
                return .closed
            }
            var days: [WatchDay] = []
            days.reserveCapacity(rawDays.count)
            for d in rawDays {
                guard let id = d["id"] as? String, !id.isEmpty,
                      let name = d["name"] as? String else {
                    continue
                }
                let n: Int
                if let iv = d["n"] as? Int { n = iv }
                else if let dv = d["n"] as? Double, dv.isFinite { n = Int(dv) }
                else { continue }
                let sug = (d["sug"] as? Bool) == true
                days.append(WatchDay(id: id, name: name, n: n, sug: sug))
            }
            let str = (dict["str"] as? [String: String]) ?? [:]
            return .days(items: days, str: str)
        case .startDay:
            return .started
        }
    }

    private nonisolated static func sendLiveRequest(
        _ req: WatchStartMachine.Request,
        log: WatchLinkLog,
        onReply: @escaping @Sendable (WatchStartResponse) -> Void
    ) {
        guard WCSession.isSupported(),
              WCSession.default.activationState == .activated,
              WCSession.default.isReachable else {
            onReply(.closed)
            return
        }
        let payload: [String: Any]
        let kind: String
        switch req {
        case .days:
            kind = "days"
            payload = ["kind": "days"]
        case .startDay(let id, let reqId, let atMs):
            kind = "startDay"
            payload = [
                "kind": "startDay",
                "dayId": id,
                "reqId": reqId,
                "at": atMs
            ]
        }
        Task { await log.record("live_send", details: "kind=\(kind)") }
        WCSession.default.sendMessage(
            payload,
            replyHandler: { @Sendable reply in
                let parsed = WatchStore.parseLiveReply(for: req, dict: reply)
                Task { await log.record("live_reply", details: "kind=\(kind)") }
                onReply(parsed)
            },
            errorHandler: { @Sendable error in
                let nsErr = error as NSError
                Task { await log.record("live_err", details: "kind=\(kind) domain=\(nsErr.domain) code=\(nsErr.code)") }
                onReply(.closed)
            }
        )
    }

    private func logEvent(_ event: String, details: String = "") {
        let log = self.linkLog
        Task { await log.record(event, details: details) }
    }

    func ensureLoaded() async {
        if loadState == .loaded {
            return
        }
        if let loadTask {
            await loadTask.value
            return
        }
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            let snap = await self.outbox.load()
            self.applySnapshot(snap)
        }
        loadTask = task
        await task.value
        if loadState == .unknown {
            loadTask = nil
        }
    }

    func activate() {
        guard !activated else { return }
        activated = true

        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.ensureLoaded()
            await self.recoverActiveWorkout()
            // Re-check after await that the same workout is still current and not ended.
            if let cur = self.rawState,
               !cur.wid.isEmpty,
               cur.wid != self.endedWid,
               !self.viewState.finished,
               !self.workout.isSessionRunning {
                self.workout.startSession()
            }
            self.startRetryLoopIfNeeded()
            self.flushOutbox()
            self.updateNudgeLoop()
        }

        if WCSession.isSupported() {
            let session = WCSession.default
            session.delegate = self
            session.activate()
        }
    }

    func onBecomeActive() {
        isAppActive = true
        sendFlags.setRetryAllowed(isAppActive || workout.isSessionRunning)
        if loadState == .unknown {
            Task { @MainActor [weak self] in
                await self?.ensureLoaded()
            }
        }
        recomputeScreen()
        publishOutboxContext()
        flushOutbox()
        startRetryLoopIfNeeded()
        updateNudgeLoop()
        if let h = autoStopDisplayHold, autoStopFailedKey != nil {
            let secs = h.secs ?? h.target ?? WatchFlow.defaultHoldTarget
            autoStopHold(wid: h.wid, set: h.set, secs: secs, weight: h.weight, unit: h.unit)
        }
        if let machine = startMachine {
            Task { await machine.setActive(true) }
        }
    }

    func onResignActive() {
        isAppActive = false
        sendFlags.setRetryAllowed(isAppActive || workout.isSessionRunning)
        if let machine = startMachine {
            Task { await machine.setActive(false) }
        }
    }

    func reconcileRestNow() {
        recomputeScreen()
    }

    func recoverActiveWorkout() async {
        if let recoveryTask {
            await recoveryTask.value
            return
        }
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.ensureLoaded()
            self.recoveryBaseline = (self.loadState == .loaded)
                ? WatchFlow.RecoveryBaseline(wid: self.rawState?.wid ?? "", gen: self.gen)
                : nil
            await self.workout.recoverIfActive { [weak self] in
                guard let self else { return false }
                return WatchFlow.evaluateRecoveryKeep(
                    loadState: self.loadState,
                    wid: self.rawState?.wid,
                    endedWid: self.endedWid,
                    finished: self.viewState.finished,
                    gen: self.gen,
                    baseline: &self.recoveryBaseline
                )
            }
            self.recoveryBaseline = nil
            self.startRetryLoopIfNeeded()
            self.updateNudgeLoop()
        }
        recoveryTask = task
        await task.value
        recoveryTask = nil
    }

    func handleWorkoutConfiguration(_ config: HKWorkoutConfiguration) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.ensureLoaded()
            let expectedWid = self.rawState?.wid ?? ""
            await self.workout.requestAuthorization()
            // Re-check after await: if a workout is current and already ended, or switched, do not start.
            if let cur = self.rawState, !cur.wid.isEmpty {
                if cur.wid == self.endedWid || self.viewState.finished {
                    return
                }
                if !expectedWid.isEmpty && cur.wid != expectedWid {
                    return
                }
            }
            self.workout.startSession(configuration: config)
            self.startRetryLoopIfNeeded()
            self.updateNudgeLoop()
            if self.rawState == nil || self.rawState?.wid.isEmpty == true {
                self.scheduleNoStateTimeout()
            }
        }
    }

    private func scheduleNoStateTimeout() {
        noStateTimeoutTask?.cancel()
        noStateTimeoutTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 20 * 1_000_000_000)
            guard !Task.isCancelled, let self else { return }
            guard self.loadState == .loaded else { return }
            let hasActiveState: Bool
            if let cur = self.rawState, !cur.wid.isEmpty {
                hasActiveState = (cur.wid != self.endedWid && !self.viewState.finished)
            } else {
                hasActiveState = false
            }
            if !hasActiveState && self.workout.isSessionRunning {
                self.workout.endAndDiscard()
                self.updateNudgeLoop()
            }
        }
    }

    func label(_ key: String, fallback: String) -> String {
        if let custom = viewState.str[key], !custom.isEmpty {
            return custom
        }
        return NSLocalizedString(fallback, comment: "")
    }

    func formatLabel(_ key: String, fallback: String, args: [String: String]) -> String {
        var out = label(key, fallback: fallback)
        for (k, v) in args {
            out = out.replacingOccurrences(of: "{\(k)}", with: v)
        }
        return out
    }

    func startLabel(_ key: String, fallback: String) -> String {
        if let custom = startStrings[key], !custom.isEmpty {
            return custom
        }
        return NSLocalizedString(fallback, comment: "")
    }

    func retryStartDays() {
        guard let machine = startMachine else { return }
        Task {
            await machine.setActive(isAppActive)
            await machine.setVisible(true)
            await machine.retry()
        }
    }

    func startWorkoutDay(_ day: WatchDay) {
        guard let machine = startMachine else { return }
        let reqId = UUID().uuidString
        Task {
            _ = await machine.startDay(day, reqId: reqId)
        }
    }

    func dismissFinished() {
        finishedDismissTask?.cancel()
        finishedDismissTask = nil
        if let wid = rawState?.wid, !wid.isEmpty {
            dismissedEndedWid = wid
        } else if let ew = endedWid, !ew.isEmpty {
            dismissedEndedWid = ew
        }
        recomputeScreen()
    }

    // MARK: - User Actions (one serial queue; wid and unit captured before first await)

    private func enqueueSerial(_ work: @escaping @MainActor () async -> Void) {
        let prev = actionChain
        actionChain = Task { @MainActor in
            await prev?.value
            await work()
        }
    }

    private func submitAction(
        haptic: WKHapticType?,
        onSaved: (@MainActor () -> Void)? = nil,
        onWriteFailed: (@MainActor () -> Void)? = nil,
        make: @escaping @Sendable (_ src: String, _ n: Int, _ gen: Int64) -> WatchCommand
    ) {
        enqueueSerial { [weak self] in
            guard let self else { return }
            let result = await self.outbox.enqueueCommand(make: make)
            switch result {
            case .saved(_, let snap):
                self.saveError = nil
                onSaved?()
                self.applySnapshot(snap)
                self.publishOutboxContext(force: true)
                if let haptic {
                    WKInterfaceDevice.current().play(haptic)
                }
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                onWriteFailed?()
                // Do not advance screen or play success haptic; let the user retry.
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func logSet(item: WatchItem, set: WatchSet, weight: Double, reps: Int) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        if item.hold && reps < 1 { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        let itemU = item.u
        let setU = set.u
        let wasPaused = viewState.paused
        submitAction(
            haptic: .click,
            onSaved: { [weak self] in
                if wasPaused { self?.workout.resume() }
            }
        ) { src, n, gen in
            WatchCommand.log(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen,
                item: itemU,
                set: setU,
                w: weight,
                r: reps
            )
        }
    }

    func saveFirstWeight(
        item: WatchItem,
        weight: Double,
        unit: String? = nil,
        sets: [WatchFirstSetTuple]? = nil
    ) {
        let wid = viewState.wid
        let resolvedUnit = unit ?? viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        let itemU = item.u
        let resolvedSets = sets ?? item.first.flatMap { WatchFlow.firstSets(from: $0, weight: weight) }
        submitAction(haptic: .click) { src, n, gen in
            WatchCommand.first(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: resolvedUnit,
                gen: gen,
                item: itemU,
                w: weight,
                localFirstSets: resolvedSets
            )
        }
    }

    func saveBaseWeight(machine: WatchMachineAsk, weight: Double) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        let key = machine.k
        submitAction(haptic: .click) { src, n, gen in
            WatchCommand.base(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen,
                k: key,
                w: max(0, weight)
            )
        }
    }

    private func commitHold(
        _ mutation: WatchFlow.HoldMutation,
        haptic: WKHapticType?,
        onSaved: (@MainActor () -> Void)? = nil
    ) {
        enqueueSerial { [weak self] in
            guard let self else { return }
            let res = await self.outbox.updateHold { current in
                WatchFlow.applyHoldMutation(mutation, to: current)
            }
            switch res {
            case .saved(let snap):
                self.saveError = nil
                self.applySnapshot(snap)
                if let haptic {
                    WKInterfaceDevice.current().play(haptic)
                }
                onSaved?()
            case .writeFailed(let snap):
                self.applySnapshot(snap)
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func startHold(item: WatchItem, set: WatchSet, target: Int, weight: Double? = nil) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        guard !isSavingHold else { return }
        if let h = effectiveHoldTimer, h.wid == wid, h.set == set.u, h.startedAt != nil {
            return
        }
        isSavingHold = true
        let clampedTarget = WatchFlow.clampHoldTarget(target)
        let startedAt = Date().timeIntervalSince1970 * 1000.0
        let itemU = item.u
        let setU = set.u
        let holdId = UUID().uuidString
        let storedWeight: Double? = item.opts.isEmpty ? nil : ((weight ?? (set.w - item.base)) + item.base)
        let unitArg = weight != nil ? unit : nil
        let wasPaused = viewState.paused
        enqueueSerial { [weak self] in
            guard let self else { return }
            defer { self.isSavingHold = false }
            let cmdRes = await self.outbox.updateHoldAndEnqueueCommand(
                transform: { current in
                    WatchFlow.applyHoldMutation(
                        .start(wid: wid, set: setU, holdId: holdId, startedAt: startedAt, target: clampedTarget, weight: weight, unit: unitArg),
                        to: current
                    )
                },
                make: { src, n, gen in
                    WatchCommand.holdStart(
                        src: src,
                        n: n,
                        wid: wid,
                        at: startedAt,
                        unit: unit,
                        gen: gen,
                        item: itemU,
                        set: setU,
                        holdId: holdId,
                        target: clampedTarget,
                        w: storedWeight
                    )
                }
            )
            switch cmdRes {
            case .saved(_, let cmdSnap):
                self.saveError = nil
                if wasPaused { self.workout.resume() }
                self.applySnapshot(cmdSnap)
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.click)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func pauseHold(item: WatchItem, set: WatchSet) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let rawAt = Date().timeIntervalSince1970 * 1000.0
        let at = (viewState.paused && viewState.pausedAt != nil) ? min(rawAt, viewState.pausedAt!) : rawAt
        let setU = set.u
        let curHoldId = (effectiveHoldTimer?.wid == wid && effectiveHoldTimer?.set == setU) ? effectiveHoldTimer?.holdId : nil
        enqueueSerial { [weak self] in
            guard let self else { return }
            let cmdRes = await self.outbox.updateHoldAndEnqueueCommand(
                transform: { current in
                    WatchFlow.applyHoldMutation(.pause(wid: wid, set: setU, at: at), to: current)
                },
                make: { src, n, gen in
                    WatchCommand.holdPause(src: src, n: n, wid: wid, at: at, unit: unit, gen: gen, set: setU, holdId: curHoldId)
                }
            )
            switch cmdRes {
            case .saved(_, let snap):
                self.cancelHoldCountdown()
                self.clearAutoStopRetry()
                self.saveError = nil
                self.applySnapshot(snap)
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.click)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func resumeHold(item: WatchItem, set: WatchSet) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        guard !isSavingHold else { return }
        isSavingHold = true
        let at = Date().timeIntervalSince1970 * 1000.0
        let setU = set.u
        let curHoldId = (effectiveHoldTimer?.wid == wid && effectiveHoldTimer?.set == setU) ? effectiveHoldTimer?.holdId : nil
        let wasPaused = viewState.paused
        enqueueSerial { [weak self] in
            guard let self else { return }
            defer { self.isSavingHold = false }
            let cmdRes = await self.outbox.updateHoldAndEnqueueCommand(
                transform: { current in
                    WatchFlow.applyHoldMutation(.resume(wid: wid, set: setU, at: at), to: current)
                },
                make: { src, n, gen in
                    WatchCommand.holdResume(src: src, n: n, wid: wid, at: at, unit: unit, gen: gen, set: setU, holdId: curHoldId)
                }
            )
            switch cmdRes {
            case .saved(_, let snap):
                self.saveError = nil
                if wasPaused { self.workout.resume() }
                self.applySnapshot(snap)
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.click)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func stopHold(item: WatchItem, set: WatchSet, secs: Int, weight: Double? = nil, onSaved: (@MainActor () -> Void)? = nil) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        let setU = set.u
        let curHoldId = (effectiveHoldTimer?.wid == wid && effectiveHoldTimer?.set == setU) ? effectiveHoldTimer?.holdId : nil
        let clampedSecs = WatchFlow.clampHoldSeconds(secs)
        let unitArg = weight != nil ? unit : nil
        enqueueSerial { [weak self] in
            guard let self else { return }
            let cmdRes = await self.outbox.updateHoldAndEnqueueCommand(
                transform: { current in
                    WatchFlow.applyHoldMutation(.stop(wid: wid, set: setU, secs: clampedSecs, weight: weight, unit: unitArg), to: current)
                },
                make: { src, n, gen in
                    WatchCommand.holdStop(
                        src: src,
                        n: n,
                        wid: wid,
                        at: at,
                        unit: unit,
                        gen: gen,
                        set: setU,
                        holdId: curHoldId,
                        secs: clampedSecs
                    )
                }
            )
            switch cmdRes {
            case .saved(_, let snap):
                self.cancelHoldCountdown()
                self.clearAutoStopRetry()
                self.saveError = nil
                self.applySnapshot(snap)
                onSaved?()
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.click)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    private func clearAutoStopRetry() {
        autoStopRetryTask?.cancel()
        autoStopRetryTask = nil
        autoStopFailedKey = nil
        autoStopDisplayHold = nil
    }

    private func scheduleAutoStopRetry(wid: String, set: String, secs: Int, weight: Double?, unit: String?) {
        autoStopRetryTask?.cancel()
        guard isAppActive else {
            autoStopRetryTask = nil
            return
        }
        let key = "\(wid):\(set):\(secs)"
        autoStopRetryTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 5 * 1_000_000_000)
            guard !Task.isCancelled, let self else { return }
            self.autoStopRetryTask = nil
            guard self.isAppActive, self.autoStopFailedKey == key else { return }
            self.autoStopHold(wid: wid, set: set, secs: secs, weight: weight, unit: unit)
        }
    }

    private func autoStopHold(wid: String, set: String, secs: Int, weight: Double?, unit: String?) {
        let key = "\(wid):\(set):\(secs)"
        enqueueSerial { [weak self] in
            guard let self else { return }
            let snapBefore = await self.outbox.load()
            guard let prev = snapBefore.hold, prev.wid == wid, prev.set == set, !prev.paused, prev.startedAt != nil else {
                if self.autoStopFailedKey == key { self.clearAutoStopRetry() }
                return
            }
            let effState = snapBefore.state.map { WatchFlow.view(state: $0, overlay: snapBefore.overlay, src: snapBefore.meta.src) } ?? self.viewState
            guard !effState.paused else { return }
            guard let effHold = WatchFlow.effectiveHold(local: prev, viewState: effState),
                  !effHold.paused,
                  let effStart = effHold.startedAt else {
                if self.autoStopFailedKey == key { self.clearAutoStopRetry() }
                return
            }
            let target = WatchFlow.clampHoldTarget(effHold.target ?? secs)
            let remMs = max(0, Double(target) * 1000.0 - (effHold.heldMs ?? 0))
            let endAt = effStart + remMs
            let nowMs = Date().timeIntervalSince1970 * 1000.0
            if nowMs < endAt {
                self.recomputeScreen()
                return
            }
            guard let item = effState.items.first(where: { $0.sets.contains(where: { $0.u == set }) }),
                  let setObj = item.sets.first(where: { $0.u == set }),
                  !setObj.done else {
                self.clearAutoStopRetry()
                return
            }
            let logUnit = unit ?? effState.unit
            let storedWeight: Double = item.opts.isEmpty ? setObj.w : ((weight ?? (setObj.w - item.base)) + item.base)
            let curHoldId = effHold.holdId
            let result = await self.outbox.enqueueCommand { src, n, gen in
                WatchCommand.log(
                    src: src,
                    n: n,
                    wid: wid,
                    at: endAt,
                    unit: logUnit,
                    gen: gen,
                    item: item.u,
                    set: set,
                    holdId: curHoldId,
                    w: storedWeight,
                    r: target,
                    tgt: target
                )
            }
            switch result {
            case .saved(_, let snap):
                self.clearAutoStopRetry()
                self.saveError = nil
                self.applySnapshot(snap)
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.notification)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                let firstFailure = (self.autoStopFailedKey != key)
                self.autoStopFailedKey = key
                self.autoStopDisplayHold = WatchHoldTimer(
                    wid: wid,
                    set: set,
                    holdId: curHoldId,
                    startedAt: nil,
                    secs: target,
                    target: target,
                    bestAlerted: prev.bestAlerted,
                    weight: weight,
                    unit: unit
                )
                if firstFailure {
                    WKInterfaceDevice.current().play(.failure)
                    self.saveErrorCount += 1
                }
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.scheduleAutoStopRetry(wid: wid, set: set, secs: target, weight: weight, unit: unit)
            }
        }
    }

    func updateHoldTarget(item: WatchItem, set: WatchSet, target: Int, weight: Double? = nil) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        let unit = weight != nil ? viewState.unit : nil
        commitHold(
            .setTarget(wid: wid, set: set.u, target: target, weight: weight, unit: unit),
            haptic: nil
        )
    }

    func adjustHold(item: WatchItem, set: WatchSet, secs: Int, weight: Double? = nil) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        let unit = weight != nil ? viewState.unit : nil
        commitHold(
            .adjustSecs(wid: wid, set: set.u, secs: secs, weight: weight, unit: unit),
            haptic: nil
        )
    }

    func stepHold(item: WatchItem, set: WatchSet, delta: Int, weight: Double? = nil) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        let unit = weight != nil ? viewState.unit : nil
        commitHold(
            .deltaSecs(wid: wid, set: set.u, delta: delta, weight: weight, unit: unit),
            haptic: nil
        )
    }

    func logHoldSet(item: WatchItem, set: WatchSet, fallbackWeight: Double, fallbackSecs: Int, target: Int) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        cancelHoldCountdown()
        clearAutoStopRetry()
        let at = Date().timeIntervalSince1970 * 1000.0
        let itemU = item.u
        let setU = set.u
        enqueueSerial { [weak self] in
            guard let self else { return }
            let latestSnap = await self.outbox.load()
            let resolvedTarget = WatchFlow.clampHoldTarget(target)
            let resolvedSecs: Int
            if let h = latestSnap.hold, h.wid == wid, h.set == setU, h.startedAt == nil, let s = h.secs {
                resolvedSecs = s
            } else {
                resolvedSecs = fallbackSecs
            }
            guard resolvedSecs >= 1 else { return }
            let resolvedWeight = fallbackWeight
            let curHoldId = (latestSnap.hold?.wid == wid && latestSnap.hold?.set == setU) ? latestSnap.hold?.holdId : nil
            let result = await self.outbox.enqueueCommand { src, n, gen in
                WatchCommand.log(
                    src: src,
                    n: n,
                    wid: wid,
                    at: at,
                    unit: unit,
                    gen: gen,
                    item: itemU,
                    set: setU,
                    holdId: curHoldId,
                    w: resolvedWeight,
                    r: resolvedSecs,
                    tgt: resolvedTarget
                )
            }
            switch result {
            case .saved(_, let snap):
                self.saveError = nil
                self.applySnapshot(snap)
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.click)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func updateHoldWeight(item: WatchItem, set: WatchSet, weight: Double) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        commitHold(
            .setWeight(wid: wid, set: set.u, weight: weight, unit: viewState.unit),
            haptic: nil
        )
    }

    func resetHold(item: WatchItem, set: WatchSet) {
        let wid = viewState.wid
        let unit = viewState.unit
        let setU = set.u
        let curHoldId = (effectiveHoldTimer?.wid == wid && effectiveHoldTimer?.set == setU) ? effectiveHoldTimer?.holdId : nil
        let at = Date().timeIntervalSince1970 * 1000.0
        enqueueSerial { [weak self] in
            guard let self, !wid.isEmpty else { return }
            let cmdRes = await self.outbox.updateHoldAndEnqueueCommand(
                transform: { current in
                    WatchFlow.applyHoldMutation(.reset(wid: wid, set: setU), to: current)
                },
                make: { src, n, gen in
                    WatchCommand.holdReset(src: src, n: n, wid: wid, at: at, unit: unit, gen: gen, set: setU, holdId: curHoldId)
                }
            )
            switch cmdRes {
            case .saved(_, let snap):
                self.cancelHoldCountdown()
                self.clearAutoStopRetry()
                self.saveError = nil
                self.applySnapshot(snap)
                self.publishOutboxContext(force: true)
                WKInterfaceDevice.current().play(.click)
                self.flushOutbox()
                self.restartNudgeLoop()
            case .writeFailed:
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func rateItem(_ item: WatchItem, feel: String?) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        let itemU = item.u
        submitAction(haptic: .click) { src, n, gen in
            WatchCommand.rate(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen,
                item: itemU,
                feel: feel
            )
        }
    }

    func addRest(ref: String, secs: Double = 15) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let prevTracked = trackedRest
        let hadRest = (trackedRest?.wid == wid && trackedRest?.ref == ref)
        if hadRest {
            pendingRestEditCount += 1
            trackedRest?.until += secs * 1000.0
            trackedRest?.alerted = false
            trackedRest?.skippedByWatch = false
            trackedRest?.pendingEdit = true
            cancelRestTimer()
        }
        let at = Date().timeIntervalSince1970 * 1000.0
        let wasPaused = viewState.paused
        submitAction(
            haptic: nil,
            onSaved: { [weak self] in
                guard let self else { return }
                if wasPaused { self.workout.resume() }
                guard hadRest else { return }
                self.pendingRestEditCount = max(0, self.pendingRestEditCount - 1)
                if self.pendingRestEditCount == 0,
                   self.trackedRest?.wid == wid,
                   self.trackedRest?.ref == ref {
                    self.trackedRest?.pendingEdit = false
                }
            },
            onWriteFailed: { [weak self] in
                guard let self, hadRest else { return }
                self.pendingRestEditCount = max(0, self.pendingRestEditCount - 1)
                if self.pendingRestEditCount == 0 {
                    self.trackedRest = prevTracked
                } else if self.trackedRest?.wid == wid, self.trackedRest?.ref == ref {
                    self.trackedRest?.until -= secs * 1000.0
                }
                self.recomputeScreen()
            }
        ) { src, n, gen in
            WatchCommand.add(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen,
                ref: ref,
                secs: secs
            )
        }
    }

    func skipRest(ref: String) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let prevTracked = trackedRest
        let hadRest = (trackedRest?.wid == wid && trackedRest?.ref == ref)
        if hadRest {
            pendingRestEditCount += 1
            trackedRest?.skippedByWatch = true
            trackedRest?.pendingEdit = true
            cancelRestTimer()
        }
        let at = Date().timeIntervalSince1970 * 1000.0
        let wasPaused = viewState.paused
        submitAction(
            haptic: nil,
            onSaved: { [weak self] in
                guard let self else { return }
                if wasPaused { self.workout.resume() }
                guard hadRest else { return }
                self.pendingRestEditCount = max(0, self.pendingRestEditCount - 1)
                if self.pendingRestEditCount == 0,
                   self.trackedRest?.wid == wid,
                   self.trackedRest?.ref == ref {
                    self.trackedRest?.pendingEdit = false
                }
            },
            onWriteFailed: { [weak self] in
                guard let self, hadRest else { return }
                self.pendingRestEditCount = max(0, self.pendingRestEditCount - 1)
                if self.pendingRestEditCount == 0 {
                    self.trackedRest = prevTracked
                }
                self.recomputeScreen()
            }
        ) { src, n, gen in
            WatchCommand.skip(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen,
                ref: ref
            )
        }
    }

    func finishWorkout(feel: String) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        submitAction(haptic: .success) { src, n, gen in
            WatchCommand.finish(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen,
                feel: feel
            )
        }
    }

    func pauseWorkout() {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty, !viewState.paused else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        submitAction(
            haptic: .stop,
            onSaved: { [weak self] in
                guard let self else { return }
                self.workout.pause()
                self.controlsReturnTick += 1
            }
        ) { src, n, gen in
            WatchCommand.pause(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen
            )
        }
    }

    func resumeWorkout() {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty, viewState.paused else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        submitAction(
            haptic: .start,
            onSaved: { [weak self] in
                guard let self else { return }
                self.workout.resume()
                self.controlsReturnTick += 1
            }
        ) { src, n, gen in
            WatchCommand.resume(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen
            )
        }
    }

    func cancelWorkout() {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        submitAction(
            haptic: .failure,
            onSaved: { [weak self] in
                guard let self else { return }
                self.workout.endAndDiscard()
                self.updateNudgeLoop()
            }
        ) { src, n, gen in
            WatchCommand.cancel(
                src: src,
                n: n,
                wid: wid,
                at: at,
                unit: unit,
                gen: gen
            )
        }
    }

    // MARK: - Transport

    fileprivate func handleIncomingEnvelope(_ envelope: WatchEnvelope) {
        logEvent("env", details: "seq=\(envelope.seq) gen=\(envelope.gen)")
        Task { @MainActor in
            let res = await self.outbox.applyEnvelope(envelope)
            if res.writeFailed {
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
                return
            }
            guard res.accepted else { return }
            self.saveError = nil

            // Discard old session and its metrics BEFORE applying a new workout or reset.
            if res.didResetSession || res.didChangeWorkoutWid || res.didEndCurrent {
                self.clearAutoStopRetry()
                self.workout.endAndDiscard()
            }
            if res.didResetSession {
                await self.linkLog.erase()
                await self.sender?.resetBackoff()
            }
            self.unsupportedVersion = res.unsupportedVersion
            let prevPending = self.pendingCount
            self.applySnapshot(res.snapshot)
            if res.didResetSession || res.snapshot.outbox.count != prevPending {
                self.publishOutboxContext(force: true)
            }

            let currentWid = self.rawState?.wid ?? ""
            let isActive = !currentWid.isEmpty && currentWid != self.endedWid && !self.viewState.finished && !self.viewState.cancelled
            if isActive {
                self.dismissedEndedWid = nil
                self.finishedDismissTask?.cancel()
                self.finishedDismissTask = nil
                if let machine = self.startMachine {
                    Task {
                        await machine.workoutStateArrived()
                        await machine.setVisible(false)
                    }
                }
                self.noStateTimeoutTask?.cancel()
                self.noStateTimeoutTask = nil
                if !self.workout.isSessionRunning {
                    await self.workout.requestAuthorization()
                    // Re-check after await that the same wid is still current and not ended.
                    guard let after = self.rawState,
                          after.wid == currentWid,
                          after.wid != self.endedWid,
                          !self.viewState.finished,
                          !self.workout.isSessionRunning else {
                        self.updateNudgeLoop()
                        return
                    }
                    self.workout.startSession()
                    self.sendFlags.setRetryAllowed(self.isAppActive || self.workout.isSessionRunning)
                    self.startRetryLoopIfNeeded()
                }
            }
            self.flushOutbox()
            self.updateNudgeLoop()
        }
    }

    private func flushOutbox() {
        guard let sender, WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else { return }
        Task {
            _ = await sender.flushNow()
        }
    }

    private func publishOutboxContext(force: Bool = false) {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        let logRef = self.linkLog
        let outboxRef = self.outbox
        let currentGen = self.gen
        Task { @MainActor [weak self] in
            guard let self else { return }
            let snap = await outboxRef.load()
            let ordered = snap.outbox.sorted { $0.n < $1.n }
            let slice = Array(ordered.prefix(100))
            let key = "\(currentGen):" + slice.map(\.id).joined(separator: ",")
            if !force && key == self.lastContextKey {
                return
            }
            let encoder = JSONEncoder()
            let encoded = slice.compactMap { try? encoder.encode($0) }
            let payload: [String: Any] = [
                "cmds": encoded,
                "gen": NSNumber(value: currentGen),
                "t": Date().timeIntervalSince1970 * 1000.0
            ]
            do {
                try session.updateApplicationContext(payload)
                self.lastContextKey = key
                let firstN = slice.first.map { String($0.n) } ?? "-"
                await logRef.record("ctx_sent", details: "count=\(encoded.count) firstN=\(firstN)")
            } catch {
                self.lastContextKey = "" // the next retry sends it again
                let nsErr = error as NSError
                await logRef.record("ctx_err", details: "domain=\(nsErr.domain) code=\(nsErr.code)")
            }
        }
    }

    private func sendNudge() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated,
              WatchFlow.shouldNudge(
                  overlayEmpty: overlayCommands.isEmpty,
                  sessionRunning: workout.isSessionRunning,
                  reachable: session.isReachable
              ) else {
            return
        }
        session.sendMessage(
            ["kind": "nudge", "gen": gen],
            replyHandler: { @Sendable _ in },
            errorHandler: { @Sendable _ in }
        )
    }

    private func restartNudgeLoop() {
        nudgeTask?.cancel()
        nudgeTask = nil
        updateNudgeLoop()
    }

    private func updateNudgeLoop() {
        let reachable = WCSession.isSupported() && WCSession.default.isReachable
        guard WatchFlow.shouldNudge(
            overlayEmpty: overlayCommands.isEmpty,
            sessionRunning: workout.isSessionRunning,
            reachable: reachable
        ) else {
            nudgeTask?.cancel()
            nudgeTask = nil
            return
        }
        guard nudgeTask == nil else { return }
        nudgeTask = Task { @MainActor [weak self] in
            var idx = 0
            while !Task.isCancelled {
                let delaySec = WatchFlow.nextNudgeDelay(afterIndex: idx)
                try? await Task.sleep(nanoseconds: UInt64(delaySec * 1_000_000_000))
                guard !Task.isCancelled, let self else { return }
                let nowReachable = WCSession.isSupported() && WCSession.default.isReachable
                guard WatchFlow.shouldNudge(
                    overlayEmpty: self.overlayCommands.isEmpty,
                    sessionRunning: self.workout.isSessionRunning,
                    reachable: nowReachable
                ) else {
                    self.nudgeTask = nil
                    return
                }
                self.sendNudge()
                idx += 1
            }
        }
    }

    private func startRetryLoopIfNeeded() {
        guard retryTask == nil else { return }
        retryTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 10 * 1_000_000_000)
                guard let self else { return }
                if self.loadState == .unknown {
                    await self.ensureLoaded()
                }
                if self.pendingCount > 0 && (self.workout.isSessionRunning || self.isAppActive) {
                    self.publishOutboxContext()
                    self.flushOutbox()
                }
                self.recomputeScreen()
            }
        }
    }

    private func applySnapshot(_ snap: WatchOutbox.Snapshot) {
        let becameLoaded = (self.loadState == .unknown && snap.loaded)
        if snap.loaded {
            self.loadState = .loaded
        }
        self.src = snap.meta.src
        self.gen = snap.meta.gen
        self.confirmedWid = snap.meta.confirmedWid
        self.endedWid = snap.meta.endedWid
        self.endedHow = snap.meta.endedHow
        self.unsupportedVersion = snap.meta.unsupportedVersion
        self.rawState = snap.state
        self.overlayCommands = snap.overlay
        if let disp = self.autoStopDisplayHold,
           let real = snap.hold,
           real.wid == disp.wid, real.set == disp.set, real.startedAt != nil {
            self.holdTimer = disp
        } else {
            if self.autoStopFailedKey != nil { self.clearAutoStopRetry() }
            self.holdTimer = snap.hold
        }
        self.pendingCount = snap.outbox.count
        if snap.loadError {
            self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
            self.saveErrorCount += 1
        }
        self.recomputeScreen()
        if becameLoaded && self.workout.isSessionRunning && !WatchFlow.shouldKeepRecoveredSession(
            loadState: .loaded,
            wid: self.rawState?.wid,
            endedWid: self.endedWid,
            finished: self.viewState.finished
        ) {
            self.workout.endAndDiscard()
            self.updateNudgeLoop()
        }
    }

    private func recomputeScreen() {
        let now = Date().timeIntervalSince1970 * 1000.0
        guard let rawState else {
            self.viewState = WatchState()
            self.isConfirmedSaved = false
            self.trackedRest = nil
            self.cancelRestTimer()
            self.finishedDismissTask?.cancel()
            self.finishedDismissTask = nil
            self.screen = .waiting
            self.activateStartPicker()
            return
        }
        if !rawState.wid.isEmpty && rawState.wid == endedWid {
            self.trackedRest = nil
            self.cancelRestTimer()
            if endedHow == "saved" && dismissedEndedWid != rawState.wid {
                var finishedState = rawState
                finishedState.finished = true
                self.viewState = finishedState
                self.isConfirmedSaved = true
                self.screen = .finished
                self.deactivateStartPicker()
                self.scheduleFinishedDismiss()
                return
            } else {
                self.viewState = WatchState()
                self.isConfirmedSaved = false
                self.finishedDismissTask?.cancel()
                self.finishedDismissTask = nil
                self.screen = .waiting
                self.activateStartPicker()
                return
            }
        }
        self.finishedDismissTask?.cancel()
        self.finishedDismissTask = nil
        let view = WatchFlow.view(state: rawState, overlay: overlayCommands, src: src)
        self.viewState = view
        self.isConfirmedSaved = (!view.wid.isEmpty && confirmedWid == view.wid)
        reconcileRestHaptic(state: view, now: now)
        reconcileHoldCountdown(state: view, now: now)
        self.screen = WatchFlow.screen(for: view, now: now)
        if case .waiting = self.screen {
            self.activateStartPicker()
        } else {
            self.deactivateStartPicker()
        }
    }

    private func activateStartPicker() {
        guard case .waiting = screen, let machine = startMachine else { return }
        Task {
            await machine.setVisible(true)
        }
    }

    private func deactivateStartPicker() {
        guard let machine = startMachine else { return }
        Task {
            await machine.setVisible(false)
        }
    }

    private func scheduleFinishedDismiss() {
        guard finishedDismissTask == nil else { return }
        finishedDismissTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 10 * 1_000_000_000)
            guard !Task.isCancelled, let self else { return }
            self.dismissFinished()
        }
    }

    private func cancelRestTimer() {
        restHapticTask?.cancel()
        restHapticTask = nil
        scheduledRestKey = nil
    }

    private func cancelHoldCountdown() {
        holdCountdownTask?.cancel()
        holdCountdownTask = nil
        scheduledHoldKey = nil
    }

    private func reconcileHoldCountdown(state: WatchState, now: Double) {
        guard !state.paused,
              let hold = WatchFlow.effectiveHold(local: holdTimer, viewState: state),
              hold.wid == state.wid,
              !hold.paused,
              let startedAt = hold.startedAt else {
            cancelHoldCountdown()
            return
        }
        let item = state.items.first(where: { $0.sets.contains(where: { $0.u == hold.set }) })
        let target = WatchFlow.clampHoldTarget(hold.target ?? item?.target ?? WatchFlow.defaultHoldTarget)
        let remMs = max(0, Double(target) * 1000.0 - (hold.heldMs ?? 0))
        let endMs = startedAt + remMs
        if now >= endMs {
            cancelHoldCountdown()
            let failKey = "\(hold.wid):\(hold.set):\(target)"
            if autoStopFailedKey == failKey { return }
            autoStopHold(wid: hold.wid, set: hold.set, secs: target, weight: hold.weight, unit: hold.unit)
            return
        }
        let key = "\(hold.wid):\(hold.set):\(startedAt):\(target):\(Int(hold.heldMs ?? 0))"
        if scheduledHoldKey == key && holdCountdownTask != nil {
            return
        }
        cancelHoldCountdown()
        scheduledHoldKey = key
        let wid = hold.wid
        let setU = hold.set
        let weight = hold.weight
        let unit = hold.unit
        holdCountdownTask = Task { @MainActor [weak self] in
            for remain in [3, 2, 1] {
                let tickAt = endMs - Double(remain) * 1000.0
                let delayMs = tickAt - Date().timeIntervalSince1970 * 1000.0
                if delayMs > 0 {
                    try? await Task.sleep(nanoseconds: UInt64(delayMs * 1_000_000.0))
                    guard !Task.isCancelled, let self else { return }
                    guard self.scheduledHoldKey == key,
                          !self.viewState.paused,
                          let cur = self.effectiveHoldTimer,
                          cur.wid == wid,
                          cur.set == setU,
                          !cur.paused,
                          cur.startedAt != nil else { return }
                    WKInterfaceDevice.current().play(.click)
                }
            }
            let finalDelayMs = endMs - Date().timeIntervalSince1970 * 1000.0
            if finalDelayMs > 0 {
                try? await Task.sleep(nanoseconds: UInt64(finalDelayMs * 1_000_000.0))
            }
            guard !Task.isCancelled, let self else { return }
            guard self.scheduledHoldKey == key, !self.viewState.paused else { return }
            self.scheduledHoldKey = nil
            self.holdCountdownTask = nil
            self.autoStopHold(wid: wid, set: setU, secs: target, weight: weight, unit: unit)
        }
    }

    private func reconcileRestHaptic(state: WatchState, now: Double) {
        let result = WatchFlow.reconcileTrackedRest(
            state: state,
            now: now,
            tracked: trackedRest,
            lastAlerted: lastAlertedRest
        )
        trackedRest = result.tracked
        lastAlertedRest = result.lastAlerted
        if let alertKey = result.alertKey {
            lastAlertedRest = alertKey
            WKInterfaceDevice.current().play(.notification)
        }
        guard let active = result.tracked?.key, let delayMs = result.scheduleDelayMs else {
            cancelRestTimer()
            return
        }
        if scheduledRestKey == active && restHapticTask != nil {
            return
        }
        cancelRestTimer()
        scheduledRestKey = active
        restHapticTask = Task { @MainActor [weak self] in
            let ns = UInt64(max(1.0, delayMs) * 1_000_000.0)
            try? await Task.sleep(nanoseconds: ns)
            guard !Task.isCancelled, let self else { return }
            self.scheduledRestKey = nil
            self.restHapticTask = nil
            self.recomputeScreen()
        }
    }
}

private final class WatchSendFlags: @unchecked Sendable {
    private let lock = NSLock()
    private var allowed = true

    func setRetryAllowed(_ value: Bool) {
        lock.lock()
        allowed = value
        lock.unlock()
    }

    func retryAllowed() -> Bool {
        lock.lock()
        let v = allowed
        lock.unlock()
        return v
    }
}

extension WatchStore: WCSessionDelegate {
    nonisolated func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        let env = WatchEnvelope.fromDictionary(session.receivedApplicationContext)
        Task { @MainActor in
            if let env {
                WatchStore.shared.logEvent("ctx_recv", details: "seq=\(env.seq) gen=\(env.gen)")
                WatchStore.shared.handleIncomingEnvelope(env)
            }
            WatchStore.shared.publishOutboxContext()
            WatchStore.shared.flushOutbox()
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        let reachable = session.isReachable
        Task { @MainActor in
            WatchStore.shared.logEvent("reach", details: "reachable=\(reachable)")
            if reachable {
                WatchStore.shared.flushOutbox()
                if case .waiting = WatchStore.shared.screen, let machine = WatchStore.shared.startMachine {
                    Task {
                        await machine.setActive(WatchStore.shared.isAppActive)
                    }
                }
            }
            WatchStore.shared.updateNudgeLoop()
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let env = WatchEnvelope.fromDictionary(applicationContext) else { return }
        Task { @MainActor in
            WatchStore.shared.logEvent("ctx_recv", details: "seq=\(env.seq) gen=\(env.gen)")
            WatchStore.shared.handleIncomingEnvelope(env)
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        guard let env = WatchEnvelope.fromDictionary(message) else { return }
        Task { @MainActor in
            WatchStore.shared.handleIncomingEnvelope(env)
        }
    }
}
