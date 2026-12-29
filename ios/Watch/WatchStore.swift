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

    let workout = WatchWorkoutManager()

    private let outbox = WatchOutbox()
    private var src: String = ""
    private var gen: Int64 = 0
    private var rawState: WatchState?
    private var overlayCommands: [WatchCommand] = []
    private var confirmedWid: String?
    private var endedWid: String?
    private var endedHow: String?
    private var isSending = false
    private var activated = false
    private var loadTask: Task<Void, Never>?
    private var loadState: WatchFlow.LoadState = .unknown
    private var recoveryTask: Task<Void, Never>?
    private var recoveryBaseline: WatchFlow.RecoveryBaseline?
    private var pendingRestEditCount = 0
    private var actionChain: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?
    private var outboxBackoffTask: Task<Void, Never>?
    private var outboxBackoffAttempt = 0
    private var nudgeTask: Task<Void, Never>?
    private var noStateTimeoutTask: Task<Void, Never>?
    private var restHapticTask: Task<Void, Never>?
    private var scheduledRestKey: WatchFlow.RestKey?
    private var trackedRest: WatchFlow.TrackedRest?
    private var lastAlertedRest: WatchFlow.RestKey?
    private var workoutSub: AnyCancellable?

    private override init() {
        super.init()
        workoutSub = workout.objectWillChange.sink { [weak self] _ in
            self?.objectWillChange.send()
        }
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
        if loadState == .unknown {
            Task { @MainActor [weak self] in
                await self?.ensureLoaded()
            }
        }
        recomputeScreen()
        flushOutbox()
        startRetryLoopIfNeeded()
        updateNudgeLoop()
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
        submitAction(haptic: .click) { src, n, gen in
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

    func startHold(item: WatchItem, set: WatchSet, weight: Double? = nil) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        guard !isSavingHold else { return }
        if let h = holdTimer, h.wid == wid, h.set == set.u, h.startedAt != nil {
            return
        }
        isSavingHold = true
        let unit = weight != nil ? viewState.unit : nil
        enqueueSerial { [weak self] in
            guard let self else { return }
            defer { self.isSavingHold = false }
            let res = await self.outbox.updateHold { current in
                WatchFlow.applyHoldMutation(
                    .start(wid: wid, set: set.u, startedAt: Date().timeIntervalSince1970 * 1000.0, weight: weight, unit: unit),
                    to: current
                )
            }
            switch res {
            case .saved(let snap):
                self.saveError = nil
                self.applySnapshot(snap)
                WKInterfaceDevice.current().play(.click)
            case .writeFailed(let snap):
                self.applySnapshot(snap)
                WKInterfaceDevice.current().play(.failure)
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
            }
        }
    }

    func stopHold(item: WatchItem, set: WatchSet, secs: Int, weight: Double? = nil, onSaved: (@MainActor () -> Void)? = nil) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        let unit = weight != nil ? viewState.unit : nil
        commitHold(
            .stop(wid: wid, set: set.u, secs: secs, weight: weight, unit: unit),
            haptic: .click,
            onSaved: onSaved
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

    func logHoldSet(item: WatchItem, set: WatchSet, fallbackWeight: Double, fallbackSecs: Int) {
        let wid = viewState.wid
        let unit = viewState.unit
        guard !wid.isEmpty else { return }
        let at = Date().timeIntervalSince1970 * 1000.0
        let itemU = item.u
        let setU = set.u
        let base = item.base
        let hasOpts = !item.opts.isEmpty
        enqueueSerial { [weak self] in
            guard let self else { return }
            let latestSnap = await self.outbox.load()
            let resolvedSecs: Int
            if let h = latestSnap.hold, h.wid == wid, h.set == setU, h.startedAt == nil, let s = h.secs {
                resolvedSecs = s
            } else {
                resolvedSecs = fallbackSecs
            }
            guard resolvedSecs >= 1 else { return }
            let resolvedWeight: Double
            if hasOpts, let h = latestSnap.hold, h.wid == wid, h.set == setU, let hw = h.weight {
                let converted = WatchFlow.convertWeight(hw, from: h.unit ?? unit, to: unit)
                resolvedWeight = converted + base
            } else {
                resolvedWeight = fallbackWeight
            }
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
                    w: resolvedWeight,
                    r: resolvedSecs
                )
            }
            switch result {
            case .saved(_, let snap):
                self.saveError = nil
                self.applySnapshot(snap)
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
        commitHold(.clear, haptic: nil)
    }

    func markHoldBestAlerted(item: WatchItem, set: WatchSet) {
        let wid = viewState.wid
        guard !wid.isEmpty else { return }
        commitHold(.markBestAlerted(wid: wid, set: set.u), haptic: .success)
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
        submitAction(
            haptic: nil,
            onSaved: { [weak self] in
                guard let self, hadRest else { return }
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
        submitAction(
            haptic: nil,
            onSaved: { [weak self] in
                guard let self, hadRest else { return }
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

    // MARK: - Transport

    fileprivate func handleIncomingEnvelope(_ envelope: WatchEnvelope) {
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
                self.workout.endAndDiscard()
            }
            self.unsupportedVersion = res.unsupportedVersion
            self.applySnapshot(res.snapshot)

            let currentWid = self.rawState?.wid ?? ""
            let isActive = !currentWid.isEmpty && currentWid != self.endedWid && !self.viewState.finished
            if isActive {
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
                    self.startRetryLoopIfNeeded()
                }
            }
            self.flushOutbox()
            self.updateNudgeLoop()
        }
    }

    private func flushOutbox() {
        guard !isSending, outboxBackoffTask == nil, WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else { return }

        isSending = true
        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.sendNextLoop(session: session)
            self.isSending = false
        }
    }

    private func sendNextLoop(session: WCSession) async {
        while session.isReachable, let cmd = await outbox.peekFirst() {
            let ok = await sendOnce(session: session, dict: cmd.toDictionary())
            guard ok else { return }
            switch await outbox.markDelivered(id: cmd.id) {
            case .removed(let remaining):
                self.pendingCount = remaining
                self.outboxBackoffAttempt = 0
                self.outboxBackoffTask?.cancel()
                self.outboxBackoffTask = nil
            case .writeFailed(let remaining):
                self.pendingCount = remaining
                self.saveError = self.label("not_saved", fallback: "not_saved_try_again")
                self.saveErrorCount += 1
                self.scheduleOutboxBackoff()
                return
            }
        }
    }

    private func scheduleOutboxBackoff() {
        outboxBackoffTask?.cancel()
        let delaySec = WatchFlow.nextOutboxBackoff(attempt: outboxBackoffAttempt)
        outboxBackoffAttempt += 1
        outboxBackoffTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delaySec * 1_000_000_000))
            guard !Task.isCancelled, let self else { return }
            self.outboxBackoffTask = nil
            self.flushOutbox()
        }
    }

    private func sendOnce(session: WCSession, dict: [String: Any]) async -> Bool {
        await withCheckedContinuation { continuation in
            let flag = ResumeOnceBox(continuation)
            session.sendMessage(
                dict,
                replyHandler: { reply in
                    let ok = (reply["ok"] as? Bool) == true
                    flag.resume(ok)
                },
                errorHandler: { _ in
                    flag.resume(false)
                }
            )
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
            replyHandler: { _ in },
            errorHandler: { _ in }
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
                if self.pendingCount > 0 && self.workout.isSessionRunning {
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
        self.holdTimer = snap.hold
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
            self.screen = .waiting
            return
        }
        if !rawState.wid.isEmpty && rawState.wid == endedWid {
            self.trackedRest = nil
            self.cancelRestTimer()
            if endedHow == "saved" {
                var finishedState = rawState
                finishedState.finished = true
                self.viewState = finishedState
                self.isConfirmedSaved = true
                self.screen = .finished
                return
            } else {
                self.viewState = WatchState()
                self.isConfirmedSaved = false
                self.screen = .waiting
                return
            }
        }
        let view = WatchFlow.view(state: rawState, overlay: overlayCommands, src: src)
        self.viewState = view
        self.isConfirmedSaved = (!view.wid.isEmpty && confirmedWid == view.wid)
        reconcileRestHaptic(state: view, now: now)
        self.screen = WatchFlow.screen(for: view, now: now)
    }

    private func cancelRestTimer() {
        restHapticTask?.cancel()
        restHapticTask = nil
        scheduledRestKey = nil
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

private final class ResumeOnceBox: @unchecked Sendable {
    private var continuation: CheckedContinuation<Bool, Never>?
    private let lock = NSLock()

    init(_ continuation: CheckedContinuation<Bool, Never>) {
        self.continuation = continuation
    }

    func resume(_ value: Bool) {
        lock.lock()
        let cont = continuation
        continuation = nil
        lock.unlock()
        cont?.resume(returning: value)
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
                WatchStore.shared.handleIncomingEnvelope(env)
            }
            WatchStore.shared.flushOutbox()
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        let reachable = session.isReachable
        Task { @MainActor in
            if reachable {
                WatchStore.shared.flushOutbox()
            }
            WatchStore.shared.updateNudgeLoop()
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let env = WatchEnvelope.fromDictionary(applicationContext) else { return }
        Task { @MainActor in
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
