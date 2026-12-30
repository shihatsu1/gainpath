import Foundation

/// Pure-Foundation workout flow reducer and screen selector.
/// No clocks, no UI, no storage: `now` and command `at` timestamps are always passed in.
public enum WatchFlow {
    public enum NextTarget: Sendable, Equatable {
        case set(itemName: String, setNumber: Int, totalSets: Int, isWarmup: Bool)
        case exercise(name: String)
        case rate(itemName: String)
        case overall
    }

    public enum Screen: Sendable, Equatable {
        case waiting
        case waitingPhone
        case onPhone(item: WatchItem?)
        case ask(machine: WatchMachineAsk)
        case first(item: WatchItem, first: WatchFirstSetup)
        case set(item: WatchItem, set: WatchSet)
        case hold(item: WatchItem, set: WatchSet)
        case rest(until: Double, ref: String, rate: WatchItem?, next: NextTarget?)
        case rate(item: WatchItem)
        case overall
        case finished
    }

    public static let maxMachineBaseWeight = 500

    public static func clampMachineBase(_ value: Int) -> Int {
        min(max(0, value), maxMachineBaseWeight)
    }

    public enum LoadState: Sendable, Equatable {
        case unknown
        case loaded
    }

    public struct RecoveryBaseline: Sendable, Equatable {
        public var wid: String
        public var gen: Int64

        public init(wid: String, gen: Int64) {
            self.wid = wid
            self.gen = gen
        }
    }

    /// Evaluates whether a recovered HealthKit workout session should be kept.
    /// Before the store loads cleanly, returns `true` without fixing a baseline.
    /// On the first check after a successful load (first or retry), captures the
    /// loaded state's workout id and generation instead of using pre-load values.
    public static func evaluateRecoveryKeep(
        loadState: LoadState,
        wid: String?,
        endedWid: String?,
        finished: Bool,
        gen: Int64,
        baseline: inout RecoveryBaseline?
    ) -> Bool {
        guard loadState == .loaded else { return true }
        let currentWid = wid ?? ""
        if baseline == nil {
            baseline = RecoveryBaseline(wid: currentWid, gen: gen)
        }
        guard let expected = baseline else { return false }
        guard gen == expected.gen else { return false }
        guard shouldKeepRecoveredSession(
            loadState: loadState,
            wid: wid,
            endedWid: endedWid,
            finished: finished
        ) else {
            return false
        }
        if !expected.wid.isEmpty && currentWid != expected.wid { return false }
        return true
    }

    /// Decides whether a recovered HealthKit workout session should be kept.
    /// When the watch store has not loaded cleanly yet (`unknown`), keep the session
    /// and decide later after a successful load.
    public static func shouldKeepRecoveredSession(
        loadState: LoadState,
        wid: String?,
        endedWid: String?,
        finished: Bool
    ) -> Bool {
        guard loadState == .loaded else { return true }
        guard let wid, !wid.isEmpty else { return false }
        if wid == endedWid || finished { return false }
        return true
    }

    /// Returns the clamped seconds to send for a Crown edit, or nil only when it matches
    /// the last SENT value (never comparing against the possibly stale rendered value).
    public static func crownHoldEdit(newValue: Double, lastSent: Int?) -> Int? {
        let clamped = clampHoldSeconds(Int(newValue.rounded()))
        if clamped == lastSent { return nil }
        return clamped
    }

    public static let maxHoldSeconds = 10800
    /// Convenience default for a first-time hold (no research basis).
    public static let defaultHoldTarget = 30
    public static let minHoldTarget = 10
    public static let maxHoldTarget = 3600

    public static func clampHoldSeconds(_ value: Int) -> Int {
        min(max(1, value), maxHoldSeconds)
    }

    public static func clampHoldTarget(_ value: Int) -> Int {
        min(max(minHoldTarget, value), maxHoldTarget)
    }

    /// 10 s .. 10 min in 10 s steps; includes `current` (clamped) when outside that range or off-step.
    public static func holdTargetOptions(current: Int) -> [Int] {
        let cur = clampHoldTarget(current)
        var opts = Array(stride(from: 10, through: 600, by: 10))
        if !opts.contains(cur) {
            opts.append(cur)
            opts.sort()
        }
        return opts
    }

    public static func holdRemainingSeconds(startedAt: Double, target: Int, nowMs: Double) -> Int {
        let t = clampHoldTarget(target)
        let elapsed = Int(floor(max(0, nowMs - startedAt) / 1000.0))
        return max(0, t - elapsed)
    }

    public static func holdElapsedCapped(startedAt: Double, target: Int, nowMs: Double) -> Int {
        let t = clampHoldTarget(target)
        let elapsed = Int(((max(0, nowMs - startedAt)) / 1000.0).rounded())
        return max(1, min(t, elapsed))
    }

    /// Converts an expired running hold timer into a stopped timer capped at its target.
    public static func expireHoldIfNeeded(_ hold: WatchHoldTimer?, nowMs: Double, defaultTarget: Int = defaultHoldTarget) -> WatchHoldTimer? {
        guard let h = hold, let startedAt = h.startedAt else { return hold }
        let tgt = clampHoldTarget(h.target ?? defaultTarget)
        guard nowMs - startedAt >= Double(tgt) * 1000.0 else { return hold }
        return WatchHoldTimer(
            wid: h.wid,
            set: h.set,
            startedAt: nil,
            secs: tgt,
            target: tgt,
            bestAlerted: h.bestAlerted,
            weight: h.weight,
            unit: h.unit
        )
    }

    public struct HoldWeightSelection: Sendable, Equatable {
        public var options: [Double]
        public var index: Int
        public var weight: Double?
        public var unit: String?
    }

    /// Reconciles a weighted hold's selected display weight against updated options/units by value, never by index.
    /// If the previously chosen weight is no longer in `opts`, it is inserted so it stays selected and shown until changed.
    public static func resolveHoldWeights(
        savedWeight: Double?,
        savedUnit: String?,
        fallbackWeight: Double,
        opts: [Double],
        currentUnit: String
    ) -> HoldWeightSelection {
        guard !opts.isEmpty else {
            return HoldWeightSelection(options: [], index: 0, weight: nil, unit: nil)
        }
        guard let savedWeight else {
            let idx = SetDraft.nearestIndex(for: fallbackWeight, in: opts)
            return HoldWeightSelection(options: opts, index: idx, weight: opts[idx], unit: currentUnit)
        }
        let fromUnit = (savedUnit?.isEmpty == false) ? savedUnit! : currentUnit
        let target = convertWeight(savedWeight, from: fromUnit, to: currentUnit)
        if let exactIdx = opts.firstIndex(where: { abs($0 - target) < 1e-6 }) {
            return HoldWeightSelection(options: opts, index: exactIdx, weight: opts[exactIdx], unit: currentUnit)
        }
        var merged = opts
        merged.append(target)
        merged.sort()
        let idx = merged.firstIndex(where: { abs($0 - target) < 1e-6 }) ?? 0
        return HoldWeightSelection(options: merged, index: idx, weight: target, unit: currentUnit)
    }

    public static func reconcileHoldWeight(
        savedWeight: Double?,
        savedUnit: String?,
        fallbackWeight: Double,
        opts: [Double],
        currentUnit: String
    ) -> Int {
        resolveHoldWeights(
            savedWeight: savedWeight,
            savedUnit: savedUnit,
            fallbackWeight: fallbackWeight,
            opts: opts,
            currentUnit: currentUnit
        ).index
    }

    public static func holdTotalHeldMs(
        startedAt: Double?,
        heldMs: Double?,
        paused: Bool,
        target: Int?,
        nowMs: Double
    ) -> Double {
        let base = (heldMs ?? 0).isFinite && (heldMs ?? 0) > 0 ? (heldMs ?? 0) : 0
        var total = base
        if !paused, let start = startedAt, start.isFinite {
            total += max(0, nowMs - start)
        }
        if let t = target, t > 0 {
            return min(Double(clampHoldTarget(t)) * 1000.0, total)
        }
        return total
    }

    public static func holdHeldSecs(
        startedAt: Double?,
        heldMs: Double?,
        paused: Bool,
        target: Int?,
        nowMs: Double
    ) -> Int {
        let ms = holdTotalHeldMs(startedAt: startedAt, heldMs: heldMs, paused: paused, target: target, nowMs: nowMs)
        return max(0, Int(floor(ms / 1000.0)))
    }

    public static func holdRemainingSecs(
        startedAt: Double?,
        heldMs: Double?,
        paused: Bool,
        target: Int,
        nowMs: Double
    ) -> Int {
        let clamped = clampHoldTarget(target)
        let ms = holdTotalHeldMs(startedAt: startedAt, heldMs: heldMs, paused: paused, target: clamped, nowMs: nowMs)
        return max(0, Int(ceil((Double(clamped) * 1000.0 - ms) / 1000.0)))
    }

    /// Returns the effective hold timer by overlaying the predicted `viewState` (state + pending overlay commands)
    /// onto the local timer so workout pause/resume shifts are reflected everywhere before iPhone confirms.
    public static func effectiveHold(local: WatchHoldTimer?, viewState: WatchState) -> WatchHoldTimer? {
        guard let local else { return nil }
        guard !viewState.wid.isEmpty, viewState.wid == local.wid, viewState.holdSet == local.set else {
            return local
        }
        var eff = local
        eff.paused = viewState.holdPaused
        if viewState.holdPaused {
            eff.startedAt = nil
            eff.heldMs = viewState.holdHeldMs ?? local.heldMs ?? 0
        } else {
            eff.startedAt = viewState.holdStart ?? local.startedAt
            eff.heldMs = viewState.holdHeldMs ?? local.heldMs
        }
        if let ht = viewState.holdTarget {
            eff.target = clampHoldTarget(ht)
        }
        if let hid = viewState.holdId, !hid.isEmpty {
            eff.holdId = hid
        }
        return eff
    }

    public enum HoldMutation: Sendable, Equatable {
        case start(wid: String, set: String, holdId: String? = nil, startedAt: Double, target: Int?, weight: Double?, unit: String?)
        case pause(wid: String, set: String, at: Double)
        case resume(wid: String, set: String, at: Double)
        case reset(wid: String, set: String)
        case stop(wid: String, set: String, secs: Int, weight: Double?, unit: String?)
        case autoStop(wid: String, set: String, secs: Int, weight: Double?, unit: String?)
        case again(wid: String, set: String)
        case setTarget(wid: String, set: String, target: Int, weight: Double?, unit: String?)
        case adjustSecs(wid: String, set: String, secs: Int, weight: Double?, unit: String?)
        case deltaSecs(wid: String, set: String, delta: Int, weight: Double?, unit: String?)
        case setWeight(wid: String, set: String, weight: Double, unit: String)
        case markBestAlerted(wid: String, set: String)
        case clear
    }

    /// Applies a hold timer mutation to the latest persisted timer state inside the serialized write.
    public static func applyHoldMutation(_ mutation: HoldMutation, to current: WatchHoldTimer?) -> WatchHoldTimer? {
        switch mutation {
        case .clear:
            return nil
        case .again(let wid, let set), .reset(let wid, let set):
            // Back to the start with the target and weight the user picked.
            guard let prev = current, prev.wid == wid, prev.set == set else { return nil }
            return WatchHoldTimer(wid: wid, set: set, holdId: nil, startedAt: nil, heldMs: nil, paused: false, secs: nil, target: prev.target, bestAlerted: false, weight: prev.weight, unit: prev.unit)
        case .pause(let wid, let set, let at):
            guard let prev = current, prev.wid == wid, prev.set == set, !prev.paused, let startedAt = prev.startedAt else {
                return current
            }
            if at < startedAt { return current }
            let total = holdTotalHeldMs(startedAt: startedAt, heldMs: prev.heldMs, paused: false, target: prev.target, nowMs: at)
            return WatchHoldTimer(
                wid: wid,
                set: set,
                holdId: prev.holdId,
                startedAt: nil,
                heldMs: total,
                paused: true,
                secs: nil,
                target: prev.target,
                bestAlerted: prev.bestAlerted,
                weight: prev.weight,
                unit: prev.unit
            )
        case .resume(let wid, let set, let at):
            guard let prev = current, prev.wid == wid, prev.set == set, prev.paused else {
                return current
            }
            return WatchHoldTimer(
                wid: wid,
                set: set,
                holdId: prev.holdId,
                startedAt: at,
                heldMs: prev.heldMs ?? 0,
                paused: false,
                secs: nil,
                target: prev.target,
                bestAlerted: prev.bestAlerted,
                weight: prev.weight,
                unit: prev.unit
            )
        case .start(let wid, let set, let holdId, let startedAt, let target, let weight, let unit):
            if let prev = current, prev.wid == wid, prev.set == set, prev.startedAt != nil, !prev.paused {
                return current
            }
            let keepTarget = target.map(clampHoldTarget) ?? current.flatMap { ($0.wid == wid && $0.set == set) ? $0.target : nil }
            return WatchHoldTimer(
                wid: wid,
                set: set,
                holdId: holdId,
                startedAt: startedAt,
                heldMs: 0,
                paused: false,
                secs: nil,
                target: keepTarget,
                bestAlerted: false,
                weight: weight,
                unit: weight != nil ? unit : nil
            )
        case .stop(let wid, let set, let secs, let weight, let unit):
            let prev = (current?.wid == wid && current?.set == set) ? current : nil
            if let prev, prev.startedAt == nil, prev.secs != nil {
                return current
            }
            let cap = prev?.target.map(clampHoldTarget)
            let clamped = cap.map { min($0, clampHoldSeconds(secs)) } ?? clampHoldSeconds(secs)
            let keepW = weight ?? prev?.weight
            let keepU = weight != nil ? unit : prev?.unit
            return WatchHoldTimer(
                wid: wid,
                set: set,
                holdId: prev?.holdId,
                startedAt: nil,
                secs: clamped,
                target: prev?.target,
                bestAlerted: prev?.bestAlerted ?? false,
                weight: keepW,
                unit: keepU
            )
        case .autoStop(let wid, let set, let secs, let weight, let unit):
            guard let prev = current, prev.wid == wid, prev.set == set, prev.startedAt != nil else {
                return current
            }
            let cap = prev.target.map(clampHoldTarget)
            let clamped = cap.map { min($0, clampHoldSeconds(secs)) } ?? clampHoldSeconds(secs)
            let keepW = weight ?? prev.weight
            let keepU = weight != nil ? unit : prev.unit
            return WatchHoldTimer(
                wid: wid,
                set: set,
                startedAt: nil,
                secs: clamped,
                target: prev.target,
                bestAlerted: prev.bestAlerted,
                weight: keepW,
                unit: keepU
            )
        case .setTarget(let wid, let set, let target, let weight, let unit):
            let prev = (current?.wid == wid && current?.set == set) ? current : nil
            if let prev, prev.startedAt != nil {
                return current
            }
            let clampedTarget = clampHoldTarget(target)
            let keepW = weight ?? prev?.weight
            let keepU = weight != nil ? unit : prev?.unit
            return WatchHoldTimer(
                wid: wid,
                set: set,
                startedAt: nil,
                secs: prev?.secs,
                target: clampedTarget,
                bestAlerted: prev?.bestAlerted ?? false,
                weight: keepW,
                unit: keepU
            )
        case .adjustSecs(let wid, let set, let secs, let weight, let unit):
            guard let prev = current, prev.wid == wid, prev.set == set, prev.startedAt == nil else {
                return current
            }
            let clamped = clampHoldSeconds(secs)
            let keepW = weight ?? prev.weight
            let keepU = weight != nil ? unit : prev.unit
            return WatchHoldTimer(
                wid: wid,
                set: set,
                startedAt: nil,
                secs: clamped,
                target: prev.target,
                bestAlerted: prev.bestAlerted,
                weight: keepW,
                unit: keepU
            )
        case .deltaSecs(let wid, let set, let delta, let weight, let unit):
            guard let prev = current, prev.wid == wid, prev.set == set, prev.startedAt == nil, let baseSecs = prev.secs else {
                return current
            }
            let clamped = clampHoldSeconds(baseSecs + delta)
            let keepW = weight ?? prev.weight
            let keepU = weight != nil ? unit : prev.unit
            return WatchHoldTimer(
                wid: wid,
                set: set,
                startedAt: nil,
                secs: clamped,
                target: prev.target,
                bestAlerted: prev.bestAlerted,
                weight: keepW,
                unit: keepU
            )
        case .setWeight(let wid, let set, let weight, let unit):
            guard var h = current, h.wid == wid, h.set == set else {
                return current
            }
            if h.weight == weight && h.unit == unit {
                return h
            }
            h.weight = weight
            h.unit = unit
            return h
        case .markBestAlerted(let wid, let set):
            guard var h = current, h.wid == wid, h.set == set, !h.bestAlerted else {
                return current
            }
            h.bestAlerted = true
            return h
        }
    }

    /// Stable set identifier matching `assignStableSetIds()` in `js/watch.js`.
    public static func stableSetId(itemU: String, type t: String, ordinal k: Int) -> String {
        "\(itemU)-\(t)\(k)"
    }

    /// Elapsed workout seconds at `now` (epoch ms), frozen while paused.
    public static func elapsedSeconds(for state: WatchState, now: Double) -> Int {
        guard state.startedAt > 0 else { return 0 }
        let end = state.paused ? (state.pausedAt ?? now) : now
        return max(0, Int(floor((end - state.startedAt) / 1000.0)))
    }

    /// Counts done and total sets across all items (for the controls page and cancel confirmation).
    public static func setCounts(in state: WatchState) -> (done: Int, total: Int) {
        var done = 0
        var total = 0
        for item in state.items {
            total += item.sets.count
            for set in item.sets where set.done {
                done += 1
            }
        }
        return (done, total)
    }

    /// Keeps the persisted hold timer synchronized with the iPhone state.
    /// Clears it when the workout ends/changes or the set is gone/done.
    /// When `state.holdSet == hold.set`, keeps the timer and takes start/target/paused/heldMs from the iPhone's state
    /// (unless a newer local hold command for that set is still pending in `overlay`).
    /// When `state.holdSet == nil`, a running or paused hold survives ONLY while its `holdStart`/`holdResume`/`holdPause`
    /// command is still in `overlay`; otherwise the iPhone's state wins. An idle target choice (`startedAt == nil && !paused && secs == nil`) stays.
    public static func reconcileHold(
        _ hold: WatchHoldTimer?,
        state: WatchState?,
        endedWid: String?,
        overlay: [WatchCommand] = []
    ) -> WatchHoldTimer? {
        guard let state, !state.wid.isEmpty, state.wid != endedWid else { return nil }
        guard !state.finished && !state.cancelled else { return nil }

        let setIsUndone: (String) -> Bool = { setU in
            for item in state.items {
                if let set = item.sets.first(where: { $0.u == setU }) {
                    return !set.done
                }
            }
            return false
        }

        let holdKinds: Set<String> = ["holdStart", "holdPause", "holdResume", "holdReset", "holdStop", "log"]
        let lastHoldCmdFor: (String, String?) -> WatchCommand? = { setU, targetHoldId in
            let targetId = (targetHoldId?.isEmpty == false) ? targetHoldId : nil
            return overlay
                .filter { cmd in
                    guard cmd.wid == state.wid, cmd.set == setU, holdKinds.contains(cmd.kind) else { return false }
                    if let targetId, let cmdId = cmd.holdId, !cmdId.isEmpty {
                        return cmdId == targetId
                    }
                    return true
                }
                .sorted { $0.n < $1.n }
                .last
        }

        let timerFromState: (String) -> WatchHoldTimer = { sHold in
            WatchHoldTimer(
                wid: state.wid,
                set: sHold,
                holdId: state.holdId,
                startedAt: state.holdPaused ? nil : state.holdStart,
                heldMs: state.holdHeldMs,
                paused: state.holdPaused,
                secs: nil,
                target: state.holdTarget.map(clampHoldTarget),
                bestAlerted: false
            )
        }

        if let hold, !hold.wid.isEmpty, !hold.set.isEmpty {
            guard state.wid == hold.wid else {
                if let sHold = state.holdSet, !sHold.isEmpty, setIsUndone(sHold) {
                    return timerFromState(sHold)
                }
                return nil
            }
            guard setIsUndone(hold.set) else { return nil }
            let localId = (hold.holdId?.isEmpty == false) ? hold.holdId : nil
            let stateId = (state.holdSet == hold.set && state.holdId?.isEmpty == false) ? state.holdId : nil
            if let localId, let stateId, localId != stateId {
                // Two attempts of the same set: a start made here and not confirmed yet is newer, else the iPhone's is.
                let startPending = overlay.contains { $0.wid == state.wid && $0.kind == "holdStart" && $0.holdId == localId }
                return startPending ? hold : timerFromState(hold.set)
            }
            let lastCmd = lastHoldCmdFor(hold.set, localId ?? stateId)

            if let sHold = state.holdSet, !sHold.isEmpty, sHold == hold.set {
                if let kind = lastCmd?.kind {
                    if kind == "holdReset" || kind == "log" {
                        return nil
                    }
                    if kind == "holdPause" || kind == "holdStop" {
                        return hold
                    }
                    if (kind == "holdStart" || kind == "holdResume") && state.holdPaused {
                        return hold
                    }
                }
                var updated = hold
                updated.paused = state.holdPaused
                if state.holdPaused {
                    updated.startedAt = nil
                    updated.heldMs = state.holdHeldMs ?? hold.heldMs ?? 0
                    updated.secs = nil
                } else if let hs = state.holdStart {
                    updated.startedAt = hs
                    updated.heldMs = state.holdHeldMs
                    updated.secs = nil
                }
                if let ht = state.holdTarget {
                    updated.target = clampHoldTarget(ht)
                }
                if let hid = state.holdId, !hid.isEmpty {
                    updated.holdId = hid
                }
                return updated
            }

            if let sHold = state.holdSet, !sHold.isEmpty, sHold != hold.set {
                if let kind = lastCmd?.kind, kind == "holdStart" || kind == "holdResume" || kind == "holdPause" {
                    return hold
                }
                if setIsUndone(sHold) {
                    return timerFromState(sHold)
                }
                return nil
            }

            // state.holdSet is nil.
            let isIdle = (hold.startedAt == nil && !hold.paused && hold.secs == nil)
            if isIdle {
                return hold
            }
            if let kind = lastCmd?.kind, kind == "holdStart" || kind == "holdResume" || kind == "holdPause" {
                return hold
            }
            // Otherwise the iPhone's state wins (stopped/reset/paused cleared on iPhone).
            return nil
        }

        if let sHold = state.holdSet, !sHold.isEmpty, setIsUndone(sHold) {
            if let kind = lastHoldCmdFor(sHold, state.holdId)?.kind, kind == "holdReset" || kind == "holdStop" || kind == "log" {
                return nil
            }
            return timerFromState(sHold)
        }
        return nil
    }

    /// Pure nudge schedule (seconds after the last command while overlay is non-empty).
    public static let nudgeIntervalsSec: [Double] = [2, 5, 10, 20]
    public static let nudgeRepeatSec: Double = 30

    /// Returns the delay in seconds for the nudge at zero-based step `index`:
    /// 2, 5, 10, 20 s after the last command, then every 30 s.
    public static func nextNudgeDelay(afterIndex index: Int) -> Double {
        if index < 0 { return nudgeIntervalsSec[0] }
        if index < nudgeIntervalsSec.count { return nudgeIntervalsSec[index] }
        return nudgeRepeatSec
    }

    /// Returns true only when the watch should send a `{kind:"nudge"}` message.
    public static func shouldNudge(overlayEmpty: Bool, sessionRunning: Bool, reachable: Bool) -> Bool {
        !overlayEmpty && sessionRunning && reachable
    }

    /// Outbox removal write-failure backoff delays (seconds): 2, 5, 15, 60.
    public static let outboxBackoffSec: [Double] = [2, 5, 15, 60]

    public static func nextOutboxBackoff(attempt index: Int) -> Double {
        if index <= 0 { return outboxBackoffSec[0] }
        if index < outboxBackoffSec.count { return outboxBackoffSec[index] }
        return outboxBackoffSec[outboxBackoffSec.count - 1]
    }

    /// Key uniquely identifying a rest instance (workout, rest reference, deadline).
    public struct RestKey: Sendable, Equatable {
        public var wid: String
        public var ref: String
        public var until: Double

        public init(wid: String, ref: String, until: Double) {
            self.wid = wid
            self.ref = ref
            self.until = until
        }
    }

    public struct RestReconcileResult: Sendable, Equatable {
        public var active: RestKey?
        public var alertKey: RestKey?
        public var scheduleDelayMs: Double?
        public var lastAlerted: RestKey?
        public var expired: Bool

        public init(
            active: RestKey? = nil,
            alertKey: RestKey? = nil,
            scheduleDelayMs: Double? = nil,
            lastAlerted: RestKey? = nil,
            expired: Bool = false
        ) {
            self.active = active
            self.alertKey = alertKey
            self.scheduleDelayMs = scheduleDelayMs
            self.lastAlerted = lastAlerted
            self.expired = expired
        }
    }

    public static let restLateAlertWindowMs: Double = 60_000
    public static let restEarlyGraceMs: Double = 1_500

    /// Tracks the running rest on the watch independently of incoming snapshots.
    public struct TrackedRest: Sendable, Equatable {
        public var wid: String
        public var ref: String
        public var until: Double
        public var alerted: Bool
        public var skippedByWatch: Bool
        public var pendingEdit: Bool

        public init(
            wid: String,
            ref: String,
            until: Double,
            alerted: Bool = false,
            skippedByWatch: Bool = false,
            pendingEdit: Bool = false
        ) {
            self.wid = wid
            self.ref = ref
            self.until = until
            self.alerted = alerted
            self.skippedByWatch = skippedByWatch
            self.pendingEdit = pendingEdit
        }

        public var key: RestKey {
            RestKey(wid: wid, ref: ref, until: until)
        }
    }

    public struct TrackedRestResult: Sendable, Equatable {
        public var tracked: TrackedRest?
        public var alertKey: RestKey?
        public var scheduleDelayMs: Double?
        public var lastAlerted: RestKey?
        public var expired: Bool

        public init(
            tracked: TrackedRest? = nil,
            alertKey: RestKey? = nil,
            scheduleDelayMs: Double? = nil,
            lastAlerted: RestKey? = nil,
            expired: Bool = false
        ) {
            self.tracked = tracked
            self.alertKey = alertKey
            self.scheduleDelayMs = scheduleDelayMs
            self.lastAlerted = lastAlerted
            self.expired = expired
        }
    }

    /// Reconciles rest completion using the watch's own record of the running rest.
    /// When an incoming state arrives without that rest:
    /// - if the deadline has passed (or passes within 1.5 s) and it wasn't alerted or skipped on the watch, alert once;
    /// - if it ended earlier than its deadline (skipped on the phone), stay silent.
    public static func reconcileTrackedRest(
        state: WatchState,
        now: Double,
        tracked: TrackedRest?,
        lastAlerted: RestKey?
    ) -> TrackedRestResult {
        if state.paused {
            let hasPausedRest = !state.wid.isEmpty
                && !state.finished
                && state.block != "phone"
                && state.ask.isEmpty
                && !state.waitingBase
                && !state.pending
                && (state.restRef?.isEmpty == false)
                && state.restEnd != nil
            if hasPausedRest, let ref = state.restRef, let until = state.restEnd {
                let nextTracked = TrackedRest(
                    wid: state.wid,
                    ref: ref,
                    until: until,
                    alerted: (lastAlerted == RestKey(wid: state.wid, ref: ref, until: until)),
                    skippedByWatch: tracked?.wid == state.wid && tracked?.ref == ref ? tracked!.skippedByWatch : false
                )
                return TrackedRestResult(tracked: nextTracked, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: false)
            }
            return TrackedRestResult(tracked: nil, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: false)
        }

        let hasIncomingRest = !state.wid.isEmpty
            && !state.finished
            && state.block != "phone"
            && state.ask.isEmpty
            && !state.waitingBase
            && !state.pending
            && (state.restRef?.isEmpty == false)
            && state.restEnd != nil

        guard hasIncomingRest, let ref = state.restRef, let until = state.restEnd else {
            guard let prev = tracked else {
                return TrackedRestResult(tracked: nil, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: false)
            }
            if !state.wid.isEmpty && prev.wid != state.wid {
                return TrackedRestResult(tracked: nil, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: false)
            }
            if state.finished {
                return TrackedRestResult(tracked: nil, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: prev.until <= now)
            }
            if prev.pendingEdit {
                if prev.skippedByWatch {
                    return TrackedRestResult(tracked: prev, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: false)
                }
                let remainingMs = prev.until - now
                if remainingMs > 0 {
                    let delay = (prev.alerted || lastAlerted == prev.key) ? nil : remainingMs
                    return TrackedRestResult(tracked: prev, alertKey: nil, scheduleDelayMs: delay, lastAlerted: lastAlerted, expired: false)
                }
                let overdueMs = now - prev.until
                let shouldAlert = !prev.alerted && lastAlerted != prev.key && overdueMs < restLateAlertWindowMs
                var next = prev
                if shouldAlert { next.alerted = true }
                return TrackedRestResult(
                    tracked: next,
                    alertKey: shouldAlert ? next.key : nil,
                    scheduleDelayMs: nil,
                    lastAlerted: shouldAlert ? next.key : lastAlerted,
                    expired: true
                )
            }
            if prev.skippedByWatch || prev.alerted || lastAlerted == prev.key {
                return TrackedRestResult(tracked: nil, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: prev.until <= now)
            }
            let remainingMs = prev.until - now
            let overdueMs = now - prev.until
            if remainingMs <= restEarlyGraceMs && overdueMs < restLateAlertWindowMs {
                return TrackedRestResult(
                    tracked: nil,
                    alertKey: prev.key,
                    scheduleDelayMs: nil,
                    lastAlerted: prev.key,
                    expired: true
                )
            }
            return TrackedRestResult(
                tracked: nil,
                alertKey: nil,
                scheduleDelayMs: nil,
                lastAlerted: lastAlerted,
                expired: remainingMs <= 0
            )
        }

        let incomingKey = RestKey(wid: state.wid, ref: ref, until: until)
        var nextTracked: TrackedRest
        var oldExpiredAlertKey: RestKey? = nil
        if let prev = tracked, prev.wid == state.wid, prev.ref == ref {
            if prev.skippedByWatch {
                return TrackedRestResult(
                    tracked: prev,
                    alertKey: nil,
                    scheduleDelayMs: nil,
                    lastAlerted: lastAlerted,
                    expired: false
                )
            }
            if prev.pendingEdit {
                // Reconciliation while a +15 s / Skip save is pending uses the edited deadline.
                nextTracked = prev
                if lastAlerted == prev.key {
                    nextTracked.alerted = true
                }
            } else if prev.until == until {
                nextTracked = prev
                if lastAlerted == incomingKey {
                    nextTracked.alerted = true
                }
            } else {
                nextTracked = TrackedRest(
                    wid: state.wid,
                    ref: ref,
                    until: until,
                    alerted: (lastAlerted == incomingKey),
                    skippedByWatch: false
                )
            }
        } else {
            // A state brings a NEW rest: if the previous record expired without an alert
            // less than 60 s ago, play one alert for the old rest first, then track the new one.
            if let prev = tracked,
               prev.wid == state.wid,
               !prev.skippedByWatch,
               !prev.alerted,
               lastAlerted != prev.key {
                let prevRemainingMs = prev.until - now
                let prevOverdueMs = now - prev.until
                if prevRemainingMs <= restEarlyGraceMs && prevOverdueMs < restLateAlertWindowMs {
                    oldExpiredAlertKey = prev.key
                }
            }
            nextTracked = TrackedRest(
                wid: state.wid,
                ref: ref,
                until: until,
                alerted: (lastAlerted == incomingKey),
                skippedByWatch: false
            )
        }

        let remainingMs = nextTracked.until - now
        if remainingMs > 0 {
            let delay = (nextTracked.alerted || lastAlerted == nextTracked.key) ? nil : remainingMs
            return TrackedRestResult(
                tracked: nextTracked,
                alertKey: oldExpiredAlertKey,
                scheduleDelayMs: delay,
                lastAlerted: oldExpiredAlertKey ?? lastAlerted,
                expired: false
            )
        }

        if let oldAlert = oldExpiredAlertKey {
            return TrackedRestResult(
                tracked: nextTracked,
                alertKey: oldAlert,
                scheduleDelayMs: nil,
                lastAlerted: oldAlert,
                expired: true
            )
        }

        let overdueMs = now - nextTracked.until
        let shouldAlert = !nextTracked.alerted && lastAlerted != nextTracked.key && overdueMs < restLateAlertWindowMs
        if shouldAlert {
            nextTracked.alerted = true
        }
        return TrackedRestResult(
            tracked: nextTracked,
            alertKey: shouldAlert ? nextTracked.key : nil,
            scheduleDelayMs: nil,
            lastAlerted: shouldAlert ? nextTracked.key : lastAlerted,
            expired: true
        )
    }

    /// Reconciles rest completion keyed by `(wid, restRef, restEnd)`.
    /// Fires the haptic once per rest, including on wake-up when less than 60 s overdue.
    /// Skipped, extended, or replaced rests never play the old deadline's alert.
    public static func reconcileRest(
        state: WatchState,
        now: Double,
        lastAlerted: RestKey?
    ) -> RestReconcileResult {
        guard !state.wid.isEmpty,
              !state.finished,
              state.block != "phone",
              state.ask.isEmpty,
              !state.waitingBase,
              !state.pending,
              let ref = state.restRef, !ref.isEmpty,
              let until = state.restEnd else {
            return RestReconcileResult(active: nil, alertKey: nil, scheduleDelayMs: nil, lastAlerted: lastAlerted, expired: false)
        }

        let key = RestKey(wid: state.wid, ref: ref, until: until)
        let remainingMs = until - now

        if remainingMs > 0 {
            let delay = (lastAlerted == key) ? nil : remainingMs
            return RestReconcileResult(active: key, alertKey: nil, scheduleDelayMs: delay, lastAlerted: lastAlerted, expired: false)
        }

        let overdueMs = now - until
        let shouldAlert = (lastAlerted != key) && (overdueMs < restLateAlertWindowMs)
        let nextAlerted = shouldAlert ? key : lastAlerted
        return RestReconcileResult(
            active: nil,
            alertKey: shouldAlert ? key : nil,
            scheduleDelayMs: nil,
            lastAlerted: nextAlerted,
            expired: true
        )
    }

    /// Stable SwiftUI view identity scoped to `wid`.
    /// Rest is keyed by `ref` (not deadline) so `+15s` preserves scroll and rating state.
    public static func screenIdentity(for screen: Screen, wid: String) -> String {
        switch screen {
        case .waiting:
            return "waiting"
        case .waitingPhone:
            return "waitingPhone-\(wid)"
        case .onPhone(let item):
            return "onPhone-\(wid)-\(item?.u ?? "")"
        case .ask(let machine):
            return "ask-\(wid)-\(machine.k)"
        case .first(let item, _):
            return "first-\(wid)-\(item.u)"
        case .set(_, let set):
            return "set-\(wid)-\(set.u)"
        case .hold(_, let set):
            return "hold-\(wid)-\(set.u)"
        case .rest(_, let ref, _, _):
            return "rest-\(wid)-\(ref)"
        case .rate(let item):
            return "rate-\(wid)-\(item.u)"
        case .overall:
            return "overall-\(wid)"
        case .finished:
            return "finished-\(wid)"
        }
    }

    public static func hasExactFirstSetKey(in keys: [String], weight: Double) -> Bool {
        let intKey = weight.rounded() == weight ? String(Int(weight)) : nil
        if let k = intKey, keys.contains(k) { return true }
        if keys.contains(String(weight)) { return true }
        return keys.contains { k in
            guard let parsed = Double(k) else { return false }
            return abs(parsed - weight) < 1e-6
        }
    }

    /// Value-and-unit-based picker draft for first-time weight setup.
    /// Untouched pickers follow a new default; touched pickers track their originally chosen
    /// value and unit across option/unit changes. When a weight falls outside the refreshed
    /// options and the payload has no exact set list for it, the picker moves visibly to the
    /// nearest option so what is shown is what is saved.
    public struct FirstWeightDraft: Sendable, Equatable {
        public var options: [Double]
        public var index: Int
        public var weight: Double
        public var unit: String
        public var touched: Bool
        public var originWeight: Double
        public var originUnit: String

        public init(def: Double, opts: [Double], unit: String) {
            let resolvedOpts = opts.isEmpty ? [def] : opts
            let idx = SetDraft.nearestIndex(for: def, in: resolvedOpts)
            self.options = resolvedOpts
            self.index = idx
            self.weight = resolvedOpts[idx]
            self.unit = unit
            self.touched = false
            self.originWeight = resolvedOpts[idx]
            self.originUnit = unit
        }

        public mutating func select(index newIndex: Int) {
            guard !options.isEmpty else { return }
            let clamped = min(max(0, newIndex), options.count - 1)
            index = clamped
            weight = options[clamped]
            originWeight = weight
            originUnit = unit
            touched = true
        }

        public mutating func sync(
            def: Double,
            opts: [Double],
            unit newUnit: String,
            availableSetKeys: [String]? = nil
        ) {
            let resolvedOpts = opts.isEmpty ? [def] : opts
            if !touched {
                let idx = SetDraft.nearestIndex(for: def, in: resolvedOpts)
                options = resolvedOpts
                index = idx
                weight = resolvedOpts[idx]
                unit = newUnit
                originWeight = resolvedOpts[idx]
                originUnit = newUnit
                return
            }
            let target = convertWeight(originWeight, from: originUnit, to: newUnit)
            if let exactIdx = resolvedOpts.firstIndex(where: { abs($0 - target) < 1e-6 }) {
                options = resolvedOpts
                index = exactIdx
                weight = resolvedOpts[exactIdx]
                unit = newUnit
            } else if let keys = availableSetKeys, !keys.isEmpty, !hasExactFirstSetKey(in: keys, weight: target) {
                let nearest = SetDraft.nearestIndex(for: target, in: resolvedOpts)
                options = resolvedOpts
                index = nearest
                weight = resolvedOpts[nearest]
                unit = newUnit
            } else {
                var merged = resolvedOpts
                merged.append(target)
                merged.sort()
                let idx = merged.firstIndex(where: { abs($0 - target) < 1e-6 }) ?? 0
                options = merged
                index = idx
                weight = target
                unit = newUnit
            }
        }
    }

    /// Value-and-unit-based draft for machine empty weight entry.
    /// Converts from the originally chosen value and unit to avoid rounding drift.
    public struct MachineBaseDraft: Sendable, Equatable {
        public var value: Int
        public var unit: String
        public var touched: Bool
        public var originValue: Int
        public var originUnit: String

        public init(initial: Int = 0, unit: String) {
            let clamped = clampMachineBase(initial)
            self.value = clamped
            self.unit = unit
            self.touched = false
            self.originValue = clamped
            self.originUnit = unit
        }

        public mutating func set(_ newValue: Int) {
            let clamped = clampMachineBase(newValue)
            value = clamped
            originValue = clamped
            originUnit = unit
            touched = true
        }

        public mutating func sync(unit newUnit: String) {
            guard unit != newUnit else { return }
            if touched {
                let converted = convertWeight(Double(originValue), from: originUnit, to: newUnit)
                value = clampMachineBase(Int(converted.rounded()))
            }
            unit = newUnit
        }
    }

    /// Result of applying an ordered `WatchEnvelope` to watch persistent state.
    public struct EnvelopeApplyResult: Sendable, Equatable {
        public var store: WatchDiskStore
        public var accepted: Bool
        public var didResetSession: Bool
        public var didEndCurrent: Bool
        public var didChangeWorkoutWid: Bool
        public var unsupportedVersion: Bool

        public init(
            store: WatchDiskStore,
            accepted: Bool,
            didResetSession: Bool = false,
            didEndCurrent: Bool = false,
            didChangeWorkoutWid: Bool = false,
            unsupportedVersion: Bool = false
        ) {
            self.store = store
            self.accepted = accepted
            self.didResetSession = didResetSession
            self.didEndCurrent = didEndCurrent
            self.didChangeWorkoutWid = didChangeWorkoutWid
            self.unsupportedVersion = unsupportedVersion
        }
    }

    /// Pure draft tracker for the watch set entry screen.
    /// Untouched fields follow updates from the iPhone; touched fields keep their value
    /// while `opts` and `unit` stay unchanged, otherwise reset to the new value.
    public struct SetDraft: Sendable, Equatable {
        public var weightIndex: Int
        public var reps: Int
        public var weightTouched: Bool
        public var repsTouched: Bool
        public var lastOpts: [Double]
        public var lastUnit: String

        public init(shownWeight: Double, opts: [Double], reps: Int, unit: String) {
            self.weightIndex = Self.nearestIndex(for: shownWeight, in: opts)
            self.reps = max(0, reps)
            self.weightTouched = false
            self.repsTouched = false
            self.lastOpts = opts
            self.lastUnit = unit
        }

        public mutating func touchWeight(index: Int) {
            guard !lastOpts.isEmpty else { return }
            weightIndex = min(max(0, index), lastOpts.count - 1)
            weightTouched = true
        }

        public mutating func touchReps(_ newReps: Int) {
            reps = max(0, newReps)
            repsTouched = true
        }

        public mutating func syncFromServer(shownWeight: Double, opts: [Double], reps newReps: Int, unit: String) {
            let optsOrUnitChanged = (opts != lastOpts) || (unit != lastUnit)
            if optsOrUnitChanged || !weightTouched {
                weightIndex = Self.nearestIndex(for: shownWeight, in: opts)
                if optsOrUnitChanged {
                    weightTouched = false
                }
            } else if !opts.isEmpty {
                weightIndex = min(max(0, weightIndex), opts.count - 1)
            }
            if optsOrUnitChanged || !repsTouched {
                reps = max(0, newReps)
                if optsOrUnitChanged {
                    repsTouched = false
                }
            }
            lastOpts = opts
            lastUnit = unit
        }

        public static func nearestIndex(for shownWeight: Double, in opts: [Double]) -> Int {
            guard !opts.isEmpty else { return 0 }
            return opts.enumerated()
                .min(by: { abs($0.element - shownWeight) < abs($1.element - shownWeight) })?
                .offset ?? 0
        }
    }

    /// Converts weight between kg and lbs identically to `watchConvertWeight()` in `js/watch.js`.
    public static func convertWeight(_ w: Double, from fromUnit: String, to toUnit: String) -> Double {
        guard w.isFinite, !fromUnit.isEmpty, !toUnit.isEmpty, fromUnit != toUnit else { return w }
        let factor = (fromUnit == "kg") ? 2.20462 : (1.0 / 2.20462)
        return floor(w * factor * 10.0 + 0.5) / 10.0
    }

    /// Applies an ordered iPhone -> watch envelope.
    /// Drops any envelope with `seq <= lastSeq` or `gen < current.gen`.
    public static func applyEnvelope(_ envelope: WatchEnvelope, to current: WatchDiskStore) -> EnvelopeApplyResult {
        if envelope.seq <= current.meta.lastSeq || envelope.gen < current.meta.gen {
            return EnvelopeApplyResult(store: current, accepted: false)
        }

        var next = current
        next.meta.lastSeq = envelope.seq
        var didResetSession = false
        var didEndCurrent = false
        var didChangeWorkoutWid = false
        var unsupportedVersion = false

        // Newer reset generation wipes state, outbox, overlay, hold timer, and ended markers.
        // Keep `src` and `lastN` so command numbers are never reused.
        if envelope.gen > current.meta.gen {
            next.meta.gen = envelope.gen
            next.meta.confirmedWid = nil
            next.meta.endedWid = nil
            next.meta.endedHow = nil
            next.meta.unsupportedVersion = false
            next.state = nil
            next.outbox = []
            next.overlay = []
            next.hold = nil
            didResetSession = true
        }

        // Apply `ended` before `state` so a workout that ended can never be resurrected by the same envelope.
        if let ended = envelope.ended, !ended.wid.isEmpty {
            let wasCurrent = (next.state?.wid == ended.wid)
            next.meta.endedWid = ended.wid
            next.meta.endedHow = ended.how
            if ended.how == "saved" {
                next.meta.confirmedWid = ended.wid
                // Saved is the receipt for Finish; sets still waiting are delivered late as before.
                next.outbox.removeAll { $0.wid == ended.wid && $0.kind == "finish" }
            } else if ended.how == "cancelled" {
                // Cancel discards the workout: remove cancel and every other command for that wid.
                next.outbox.removeAll { $0.wid == ended.wid }
            }
            next.overlay.removeAll { $0.wid == ended.wid }
            if wasCurrent {
                didEndCurrent = true
                if ended.how == "cancelled" {
                    next.state = nil
                }
            }
        }

        if let stateData = envelope.stateData {
            switch WatchState.decode(from: stateData) {
            case .ok(let incoming):
                next.meta.unsupportedVersion = false
                let alreadyEnded = !incoming.wid.isEmpty && incoming.wid == next.meta.endedWid
                if !alreadyEnded {
                    if let existing = next.state, !existing.wid.isEmpty, existing.wid != incoming.wid {
                        didChangeWorkoutWid = true
                    }
                    next.state = incoming
                    next.overlay = trimOverlay(next.overlay, state: incoming, src: next.meta.src)
                }
                // iPhone state.done.n is also a delivery receipt for commands from this src.
                next.outbox = trimOutbox(next.outbox, state: incoming, src: next.meta.src)
            case .unsupportedVersion:
                unsupportedVersion = true
                next.meta.unsupportedVersion = true
            case .invalid:
                break
            }
        } else if !didResetSession, let existing = next.state, !existing.wid.isEmpty {
            // No running workout on iPhone: keep state only if it matches the saved `ended.wid`
            // so the finished confirmation screen stays visible until a new workout starts.
            if !(existing.wid == next.meta.endedWid && next.meta.endedHow == "saved") {
                next.state = nil
                didEndCurrent = true
            }
        }

        if didResetSession || didEndCurrent || didChangeWorkoutWid {
            next.hold = nil
        } else {
            next.hold = reconcileHold(next.hold, state: next.state, endedWid: next.meta.endedWid, overlay: next.overlay)
        }

        return EnvelopeApplyResult(
            store: next,
            accepted: true,
            didResetSession: didResetSession,
            didEndCurrent: didEndCurrent,
            didChangeWorkoutWid: didChangeWorkoutWid,
            unsupportedVersion: unsupportedVersion || next.meta.unsupportedVersion
        )
    }

    /// Removes overlay commands ONLY for `state.wid` when `state.done.n >= n` for this `src`.
    /// Commands belonging to any other `wid` are kept until that `wid` ends.
    public static func trimOverlay(_ overlay: [WatchCommand], state: WatchState, src: String) -> [WatchCommand] {
        guard !state.wid.isEmpty else { return overlay }
        let ackedN = (state.done.src == src) ? state.done.n : 0
        return overlay.filter { cmd in
            if cmd.wid != state.wid { return true }
            return !(cmd.src == src && cmd.n <= ackedN)
        }
    }

    /// Removes outbox commands already acknowledged by `state.done` for this `src`.
    public static func trimOutbox(_ outbox: [WatchCommand], state: WatchState, src: String) -> [WatchCommand] {
        guard state.done.src == src, state.done.n > 0 else { return outbox }
        return outbox.filter { !($0.src == src && $0.n <= state.done.n) }
    }

    /// Builds the effective view state by applying overlay commands for `state.wid` in `n` order.
    public static func view(state: WatchState, overlay: [WatchCommand], src: String) -> WatchState {
        guard !state.wid.isEmpty else { return state }
        let ackedN = (state.done.src == src) ? state.done.n : 0
        let active = overlay
            .filter { $0.wid == state.wid && $0.src == src && $0.n > ackedN }
            .sorted { $0.n < $1.n }
        return active.reduce(state) { current, cmd in
            apply(current, command: cmd)
        }
    }

    /// Pure single-command reducer.
    public static func apply(_ state: WatchState, command cmd: WatchCommand) -> WatchState {
        guard !state.wid.isEmpty, cmd.wid == state.wid else {
            return state
        }
        if cmd.src == state.done.src && cmd.n <= state.done.n {
            return state
        }

        var s = state

        // Move any expired rest forward to command time before applying the command (never while paused).
        if !s.paused, let end = s.restEnd, end <= cmd.at {
            s.restEnd = nil
            s.restStart = nil
            s.restRef = nil
            s.restTotal = nil
            advanceAfterRestIfDone(&s)
        }

        func resumeIfPaused(at: Double) {
            guard s.paused else { return }
            if let pa = s.pausedAt, at < pa { return }
            let dur = s.pausedAt.map { max(0, at - $0) } ?? 0
            s.startedAt += dur
            s.pausedMs += dur
            if !s.holdPaused, let hs = s.holdStart { s.holdStart = hs + dur }
            if let rs = s.restStart { s.restStart = rs + dur }
            if let re = s.restEnd { s.restEnd = re + dur }
            s.paused = false
            s.pausedAt = nil
        }

        switch cmd.kind {
        case "holdStart":
            guard let itemU = cmd.item, let setU = cmd.set,
                  let ii = s.items.firstIndex(where: { $0.u == itemU }),
                  let si = s.items[ii].sets.firstIndex(where: { $0.u == setU }),
                  !s.items[ii].sets[si].done else {
                break
            }
            resumeIfPaused(at: cmd.at)
            if let rawW = cmd.w, !s.items[ii].bw {
                let converted = Self.convertWeight(rawW, from: cmd.unit, to: s.unit)
                s.items[ii].sets[si].w = converted
            }
            if let tgt = cmd.target {
                s.items[ii].target = clampHoldTarget(tgt)
            }
            s.holdSet = setU
            s.holdId = cmd.holdId
            s.holdStart = cmd.at
            s.holdTarget = cmd.target.map(clampHoldTarget) ?? s.items[ii].target
            s.holdPaused = false
            s.holdHeldMs = 0
            s.exi = ii
        case "holdPause":
            if let ch = cmd.holdId, !ch.isEmpty, (s.holdSet != cmd.set || s.holdId != ch) { break }
            if s.holdSet == cmd.set, !s.holdPaused, let hs = s.holdStart {
                if cmd.at < hs { break }
                let pauseAt = s.paused ? min(cmd.at, s.pausedAt ?? cmd.at) : cmd.at
                let total = holdTotalHeldMs(startedAt: hs, heldMs: s.holdHeldMs, paused: false, target: s.holdTarget, nowMs: pauseAt)
                s.holdHeldMs = total
                s.holdStart = nil
                s.holdPaused = true
                let secs = Int(floor(total / 1000.0))
                if secs >= 1, let setU = cmd.set {
                    for ii in 0..<s.items.count {
                        if let si = s.items[ii].sets.firstIndex(where: { $0.u == setU }), !s.items[ii].sets[si].done {
                            s.items[ii].sets[si].r = secs
                            break
                        }
                    }
                }
            }
        case "holdResume":
            if let ch = cmd.holdId, !ch.isEmpty, (s.holdSet != cmd.set || s.holdId != ch) { break }
            if s.holdSet == cmd.set, s.holdPaused {
                resumeIfPaused(at: cmd.at)
                s.holdPaused = false
                s.holdStart = cmd.at
            }
        case "holdReset":
            if let ch = cmd.holdId, !ch.isEmpty, (s.holdSet != cmd.set || s.holdId != ch) { break }
            if s.holdSet == cmd.set {
                s.holdSet = nil
                s.holdId = nil
                s.holdStart = nil
                s.holdTarget = nil
                s.holdPaused = false
                s.holdHeldMs = nil
                if let setU = cmd.set {
                    for ii in 0..<s.items.count {
                        if let si = s.items[ii].sets.firstIndex(where: { $0.u == setU }), !s.items[ii].sets[si].done {
                            s.items[ii].sets[si].r = 0
                            break
                        }
                    }
                }
            }
        case "holdStop":
            if let ch = cmd.holdId, !ch.isEmpty, (s.holdSet != cmd.set || s.holdId != ch) { break }
            if s.holdSet == cmd.set {
                s.holdSet = nil
                s.holdId = nil
                s.holdStart = nil
                s.holdTarget = nil
                s.holdPaused = false
                s.holdHeldMs = nil
            }
            if let setU = cmd.set, let secs = cmd.secs, secs.isFinite && secs >= 1 {
                for ii in 0..<s.items.count {
                    if let si = s.items[ii].sets.firstIndex(where: { $0.u == setU }), !s.items[ii].sets[si].done {
                        s.items[ii].sets[si].r = clampHoldSeconds(Int(secs.rounded()))
                        break
                    }
                }
            }
        case "log":
            if let ch = cmd.holdId, !ch.isEmpty, s.holdSet == cmd.set, let sh = s.holdId, !sh.isEmpty, ch != sh { break }
            resumeIfPaused(at: cmd.at)
            if s.holdSet == cmd.set {
                s.holdSet = nil
                s.holdId = nil
                s.holdStart = nil
                s.holdTarget = nil
                s.holdPaused = false
                s.holdHeldMs = nil
            }
            applyLog(&s, cmd: cmd)
        case "rate":
            applyRate(&s, cmd: cmd)
        case "skip":
            resumeIfPaused(at: cmd.at)
            if let ref = cmd.ref, s.restRef == ref {
                if let start = s.restStart, cmd.at < start { break }
                s.restEnd = nil
                s.restStart = nil
                s.restRef = nil
                s.restTotal = nil
                advanceAfterRestIfDone(&s)
            }
        case "add":
            resumeIfPaused(at: cmd.at)
            if s.pending { break }
            if let ref = cmd.ref, s.restRef == ref, let end = s.restEnd {
                if let start = s.restStart, cmd.at < start { break }
                let secs = cmd.secs ?? 15
                if secs.isFinite && secs > 0 {
                    s.restEnd = end + secs * 1000.0
                    s.restTotal = (s.restTotal ?? 0) + secs
                }
            }
        case "first":
            applyFirst(&s, cmd: cmd)
        case "base":
            applyBase(&s, cmd: cmd)
        case "finish":
            s.finished = true
            s.pending = false
            s.holdSet = nil
            s.holdStart = nil
            s.holdTarget = nil
            s.holdPaused = false
            s.holdHeldMs = nil
            s.restEnd = nil
            s.restStart = nil
            s.restRef = nil
            s.restTotal = nil
        case "pause":
            if !s.paused {
                s.paused = true
                s.pausedAt = cmd.at
            }
        case "resume":
            if s.paused {
                if let pa = s.pausedAt, cmd.at < pa { break }
                let dur = s.pausedAt.map { max(0, cmd.at - $0) } ?? 0
                s.startedAt += dur
                s.pausedMs += dur
                if !s.holdPaused, let hs = s.holdStart { s.holdStart = hs + dur }
                if let rs = s.restStart { s.restStart = rs + dur }
                if let re = s.restEnd { s.restEnd = re + dur }
                s.paused = false
                s.pausedAt = nil
            }
        case "cancel":
            s.cancelled = true
            s.pending = false
            s.holdSet = nil
            s.holdStart = nil
            s.holdTarget = nil
            s.holdPaused = false
            s.holdHeldMs = nil
            s.restEnd = nil
            s.restStart = nil
            s.restRef = nil
            s.restTotal = nil
        default:
            break
        }

        return s
    }

    /// Picks the screen to display at `now` (epoch ms).
    public static func screen(for state: WatchState, now: Double) -> Screen {
        if state.wid.isEmpty || state.items.isEmpty {
            return .waiting
        }
        if state.finished {
            return .finished
        }
        if state.cancelled {
            return state.block == "phone" ? .waitingPhone : .waiting
        }
        if state.block == "phone" {
            return .onPhone(item: safeItem(state, at: state.exi))
        }
        if let machine = state.ask.first {
            return .ask(machine: machine)
        }
        if state.waitingBase {
            return .waitingPhone
        }
        if state.pending {
            return .overall
        }

        // Active rest timer? (Frozen while paused, never expires.)
        if let end = state.restEnd, let ref = state.restRef, (state.paused || end > now) {
            let rateItem = pendingRateItem(forRestRef: ref, in: state)
            let next = nextTargetDuringRest(state: state, rateItem: rateItem)
            return .rest(until: end, ref: ref, rate: rateItem, next: next)
        }

        // The rest ended here before the iPhone said so: go on as it does.
        var state = state
        if state.restEnd != nil {
            state.restEnd = nil
            state.restStart = nil
            state.restRef = nil
            state.restTotal = nil
            advanceAfterRestIfDone(&state)
        }

        // Derived pending ratings for the current exercise or its finished superset/circuit.
        if let firstPending = pendingRatings(state.exi, in: state.items).first {
            return .rate(item: firstPending)
        }

        // Active hold set? Show that item and set before nextUndoneSet.
        if let holdSet = state.holdSet, !holdSet.isEmpty {
            for item in state.items where item.hold {
                if let set = item.sets.first(where: { $0.u == holdSet && !$0.done }) {
                    if item.setup {
                        if let first = item.first { return .first(item: item, first: first) }
                        return .onPhone(item: item)
                    }
                    if item.phoneOnly {
                        return .onPhone(item: item)
                    }
                    return .hold(item: item, set: set)
                }
            }
        }

        // Current item screen if it still has undone sets.
        if let cur = safeItem(state, at: state.exi) {
            if let set = nextUndoneSet(in: cur) {
                if cur.setup {
                    if let first = cur.first { return .first(item: cur, first: first) }
                    return .onPhone(item: cur)
                }
                if cur.phoneOnly {
                    return .onPhone(item: cur)
                }
                return cur.hold ? .hold(item: cur, set: set) : .set(item: cur, set: set)
            }
        }

        // Otherwise search forward (then wrap around) for any remaining undone sets.
        let count = state.items.count
        for offset in 1...count {
            let idx = (max(0, state.exi) + offset) % count
            let item = state.items[idx]
            if let set = nextUndoneSet(in: item) {
                if item.setup {
                    if let first = item.first { return .first(item: item, first: first) }
                    return .onPhone(item: item)
                }
                if item.phoneOnly {
                    return .onPhone(item: item)
                }
                return item.hold ? .hold(item: item, set: set) : .set(item: item, set: set)
            }
        }

        return .overall
    }

    /// Index of the next set: open warm-ups first until a work set is logged, then the first open work set
    /// (also when sets were logged out of order). Warm-ups left open never come back, as on the iPhone.
    public static func nextUndoneSetIndex(in item: WatchItem) -> Int? {
        guard let work = item.sets.firstIndex(where: { !$0.done && $0.t != "w" }) else { return nil }
        if item.sets.contains(where: { $0.done && $0.t != "w" }) { return work }
        return item.sets.firstIndex(where: { !$0.done })
    }

    public static func nextUndoneSet(in item: WatchItem) -> WatchSet? {
        guard let idx = nextUndoneSetIndex(in: item) else { return nil }
        return item.sets[idx]
    }

    // MARK: - Command helpers

    private static func applyLog(_ s: inout WatchState, cmd: WatchCommand) {
        guard let itemU = cmd.item,
              let setU = cmd.set,
              let ii = s.items.firstIndex(where: { $0.u == itemU }),
              let si = s.items[ii].sets.firstIndex(where: { $0.u == setU }) else {
            return
        }
        // Repeated log for an already done set is ignored.
        if s.items[ii].sets[si].done {
            return
        }

        let isHold = s.items[ii].hold
        let oldW = s.items[ii].sets[si].w
        let oldR = s.items[ii].sets[si].r
        let convertedW = cmd.w.map { Self.convertWeight($0, from: cmd.unit, to: s.unit) }
        let newW = convertedW ?? oldW
        let newR = cmd.r ?? oldR
        if isHold && newR < 1 {
            return
        }
        if isHold, let tgt = cmd.tgt {
            s.items[ii].target = clampHoldTarget(tgt)
        }
        let wChanged = abs(newW - oldW) > 0.0001
        let rChanged = newR != oldR

        s.items[ii].sets[si].w = newW
        s.items[ii].sets[si].r = newR
        s.items[ii].sets[si].done = true

        let setType = s.items[ii].sets[si].t
        let base = s.items[ii].base

        if s.items[ii].pyr {
            // In a pyr item, a changed FIRST work set sets later undone work sets from ramp.
            // Any other weight change stays on that set, and reps never spread.
            if setType == "x", wChanged,
               let firstWorkIdx = s.items[ii].sets.firstIndex(where: { $0.t == "x" }),
               firstWorkIdx == si,
               let rampWeights = lookupRamp(s.items[ii].ramp, shownWeight: newW - base) {
                var laterWorkIdx = 0
                for j in (si + 1)..<s.items[ii].sets.count {
                    if s.items[ii].sets[j].t == "x" {
                        if !s.items[ii].sets[j].done && laterWorkIdx < rampWeights.count {
                            s.items[ii].sets[j].w = rampWeights[laterWorkIdx] + base
                        }
                        laterWorkIdx += 1
                    }
                }
            }
        } else {
            // Copy changed w / r to ALL undone sets of the same type in that item (matching web updSet/updRep).
            // For holds, seconds never spread to other sets.
            if wChanged {
                for j in 0..<s.items[ii].sets.count {
                    if j != si && s.items[ii].sets[j].t == setType && !s.items[ii].sets[j].done {
                        s.items[ii].sets[j].w = newW
                    }
                }
            }
            if rChanged && !isHold {
                for j in 0..<s.items[ii].sets.count {
                    if j != si && s.items[ii].sets[j].t == setType && !s.items[ii].sets[j].done {
                        s.items[ii].sets[j].r = newR
                    }
                }
            }
        }

        // Superset navigation & rest rules: any set (warm-up, work, or drop) advances in the group.
        if let range = supersetRange(for: s.items[ii], itemCount: s.items.count) {
            if setType == "w" {
                // 1. First item k > P in the group with an undone warm-up -> go there, no rest.
                if ii + 1 <= range.upperBound,
                   let nextWarm = ((ii + 1)...range.upperBound).first(where: { hasUndoneWarmup(s.items[$0]) }) {
                    s.exi = nextWarm
                    s.restEnd = nil
                    s.restStart = nil
                    s.restRef = nil
                    s.restTotal = nil
                    return
                }
                // 2. Else first item in the group (from start, P included) with an undone warm-up -> warm rest, then that item.
                if let firstWarm = range.first(where: { hasUndoneWarmup(s.items[$0]) }) {
                    s.exi = firstWarm
                    setRest(&s, ref: setU, at: cmd.at, secs: s.rest.warm)
                    return
                }
                // 3. Else warm rest, then the item with undone non-warm-up sets and fewest done non-warm-up sets (lowest index on tie).
                if let nextWork = fewestDoneWorkItem(in: s.items, range: range) {
                    s.exi = nextWork
                    setRest(&s, ref: setU, at: cmd.at, secs: s.rest.warm)
                    return
                }
                // 4. Nothing left at all -> same as finished group.
                let pending = pendingRatings(ii, in: s.items)
                setRest(&s, ref: setU, at: cmd.at, secs: s.rest.work)
                if !pending.isEmpty {
                    s.exi = ii
                } else {
                    s.exi = min(s.items.count - 1, range.upperBound + 1)
                }
                return
            }

            // Non-warm-up sets (work and drop sets).
            // Next item in the group with an undone work set -> go there, no rest.
            if ii + 1 <= range.upperBound,
               let nextInGroup = ((ii + 1)...range.upperBound).first(where: { hasUndoneWorkSet(s.items[$0]) }) {
                s.exi = nextInGroup
                s.restEnd = nil
                s.restStart = nil
                s.restRef = nil
                s.restTotal = nil
                return
            }
            // Else first item in the group with an undone work set -> rest, then that item.
            if let firstInGroup = range.first(where: { hasUndoneWorkSet(s.items[$0]) }) {
                s.exi = firstInGroup
                setRest(&s, ref: setU, at: cmd.at, secs: s.rest.work)
                return
            }
            // Else all work sets in the group are done: normal rest, rate pending items in order during rest, then item after group.
            let pending = pendingRatings(ii, in: s.items)
            setRest(&s, ref: setU, at: cmd.at, secs: s.rest.work)
            if !pending.isEmpty {
                s.exi = ii // as on the iPhone; screen(for:) asks for the ratings in order
            } else {
                s.exi = min(s.items.count - 1, range.upperBound + 1)
            }
            return
        }

        // Normal (non-superset or non-work set) rest.
        s.exi = ii
        let secs = max(0, setType == "w" ? s.rest.warm : s.rest.work)
        if secs > 0 {
            s.restRef = setU
            s.restStart = cmd.at
            s.restTotal = secs
            s.restEnd = cmd.at + secs * 1000.0
        } else {
            s.restEnd = nil
            s.restStart = nil
            s.restRef = nil
            s.restTotal = nil
        }
    }

    /// Returns the tuple list from `first.sets` for the picker's shown weight.
    public static func firstSets(from first: WatchFirstSetup, weight: Double) -> [WatchFirstSetTuple]? {
        lookupFirstSets(first.sets, weight: weight)
    }

    private static func applyFirst(_ s: inout WatchState, cmd: WatchCommand) {
        guard let itemU = cmd.item,
              let ii = s.items.firstIndex(where: { $0.u == itemU }),
              s.items[ii].setup,
              let rawW = cmd.w, rawW.isFinite else {
            return
        }
        let first = s.items[ii].first
        let targetW = max(0, Self.convertWeight(rawW, from: cmd.unit, to: s.unit))
        let tuples: [WatchFirstSetTuple]
        if let localSets = cmd.localFirstSets, !localSets.isEmpty {
            tuples = localSets.map { tup in
                WatchFirstSetTuple(
                    t: tup.t,
                    w: Self.convertWeight(tup.w, from: cmd.unit, to: s.unit),
                    r: tup.r
                )
            }
        } else if let first, let found = lookupFirstSets(first.sets, weight: targetW) {
            tuples = found
        } else {
            return
        }
        let itemUVal = s.items[ii].u
        let wuCount = tuples.filter { $0.t == "w" }.count
        var typeCounts: [String: Int] = [:]
        var wuSeen = 0
        var workSeen = 0
        let built: [WatchSet] = tuples.map { tup in
            let ord = (typeCounts[tup.t] ?? 0) + 1
            typeCounts[tup.t] = ord
            let label: String
            if tup.t == "w" {
                wuSeen += 1
                label = wuCount > 1 ? "W\(wuSeen)" : "W"
            } else if tup.t == "d" {
                label = "D"
            } else {
                workSeen += 1
                label = String(workSeen)
            }
            return WatchSet(
                u: stableSetId(itemU: itemUVal, type: tup.t, ordinal: ord),
                t: tup.t,
                w: tup.w,
                r: tup.r,
                done: false,
                label: label,
                wl: ""
            )
        }
        let base = s.items[ii].base
        s.items[ii].sets = built
        s.items[ii].setup = false
        if s.items[ii].bw {
            s.items[ii].opts = []
        } else {
            var combined: [Double] = []
            let dispOf: (Double) -> Double = { w in
                base > 0 ? max(0, ((w - base) * 10.0).rounded() / 10.0) : max(0, w)
            }
            for w in first?.opts ?? [] {
                let d = dispOf(w)
                if !combined.contains(where: { abs($0 - d) < 1e-6 }) {
                    combined.append(d)
                }
            }
            for tup in tuples {
                let d = dispOf(tup.w)
                if !combined.contains(where: { abs($0 - d) < 1e-6 }) {
                    combined.append(d)
                }
            }
            s.items[ii].opts = combined.sorted()
        }
        // Keep the iPhone-supplied ramp unchanged (it matches updSet() on the phone,
        // including deload pyramids where setup tuples are flat).
        s.items[ii].first = nil
    }

    private static func applyBase(_ s: inout WatchState, cmd: WatchCommand) {
        guard let key = cmd.k, !key.isEmpty else { return }
        let hadEntry = s.ask.contains(where: { $0.k == key })
        s.ask.removeAll { $0.k == key }
        if hadEntry && s.ask.isEmpty {
            s.waitingBase = true
        }
    }

    private static func applyRate(_ s: inout WatchState, cmd: WatchCommand) {
        guard let itemU = cmd.item,
              let ii = s.items.firstIndex(where: { $0.u == itemU }) else {
            return
        }
        s.items[ii].asked = true
        if let feel = cmd.feel {
            s.items[ii].feel = feel
        }

        // While rest is running, keep exi on the current exercise as the phone does
        // so both sides show the same next exercise cue.
        if let end = s.restEnd, end > cmd.at {
            return
        }

        // If pending ratings remain in the current rating group, stay on them until drained.
        if !pendingRatings(s.exi, in: s.items).isEmpty {
            return
        }

        if let range = supersetRange(for: s.items[ii], itemCount: s.items.count),
           allWorkSetsDone(in: s.items, range: range) {
            if range.upperBound + 1 < s.items.count {
                s.exi = range.upperBound + 1
                return
            }
        }

        if !hasUndoneWorkSet(s.items[ii]) {
            let count = s.items.count
            for offset in 1..<count {
                let idx = (ii + offset) % count
                if nextUndoneSet(in: s.items[idx]) != nil {
                    s.exi = idx
                    break
                }
            }
        }
    }

    private static func advanceAfterRestIfDone(_ s: inout WatchState) {
        guard pendingRatings(s.exi, in: s.items).isEmpty else { return }
        guard s.exi >= 0 && s.exi < s.items.count else { return }
        if let range = supersetRange(for: s.items[s.exi], itemCount: s.items.count) {
            if allWorkSetsDone(in: s.items, range: range) {
                s.exi = min(s.items.count - 1, range.upperBound + 1)
            }
        } else if !hasUndoneWorkSet(s.items[s.exi]) {
            if s.exi + 1 < s.items.count {
                s.exi = s.exi + 1
            }
        }
    }

    // MARK: - Helpers

    private static func safeItem(_ state: WatchState, at index: Int) -> WatchItem? {
        guard index >= 0 && index < state.items.count else { return nil }
        return state.items[index]
    }

    private static func supersetRange(for item: WatchItem, itemCount: Int) -> ClosedRange<Int>? {
        guard let g = item.g, let ge = item.ge,
              g >= 0, ge > g, ge < itemCount else {
            return nil
        }
        return g...ge
    }

    private static func setRest(_ s: inout WatchState, ref: String, at: Double, secs rawSecs: Double) {
        let secs = max(0, rawSecs)
        if secs > 0 {
            s.restRef = ref
            s.restStart = at
            s.restTotal = secs
            s.restEnd = at + secs * 1000.0
        } else {
            s.restEnd = nil
            s.restStart = nil
            s.restRef = nil
            s.restTotal = nil
        }
    }

    private static func hasUndoneWarmup(_ item: WatchItem) -> Bool {
        // Warm-ups left open after a work set was logged count as passed over, as in nextUndoneSetIndex.
        item.sets.contains { $0.t == "w" && !$0.done } && !item.sets.contains { $0.t != "w" && $0.done }
    }

    private static func hasUndoneWorkSet(_ item: WatchItem) -> Bool {
        item.sets.contains { $0.t != "w" && !$0.done }
    }

    private static func fewestDoneWorkItem(in items: [WatchItem], range: ClosedRange<Int>) -> Int? {
        var bestIdx: Int?
        var bestDone = Int.max
        for idx in range where hasUndoneWorkSet(items[idx]) {
            let doneCount = items[idx].sets.reduce(0) { acc, set in
                acc + ((set.t != "w" && set.done) ? 1 : 0)
            }
            if doneCount < bestDone {
                bestDone = doneCount
                bestIdx = idx
            }
        }
        return bestIdx
    }

    private static func itemHasDoneWork(_ item: WatchItem) -> Bool {
        item.sets.contains { $0.done && $0.t != "w" }
    }

    private static func ratingGroup(_ index: Int, in items: [WatchItem]) -> [WatchItem] {
        guard index >= 0 && index < items.count else { return [] }
        if let range = supersetRange(for: items[index], itemCount: items.count) {
            return Array(items[range])
        }
        return [items[index]]
    }

    private static func pendingRatings(_ index: Int, in items: [WatchItem]) -> [WatchItem] {
        let group = ratingGroup(index, in: items)
        guard !group.isEmpty else { return [] }
        if group.contains(where: { hasUndoneWorkSet($0) }) { return [] }
        return group.filter { !$0.noRate && itemHasDoneWork($0) && $0.feel == nil && !$0.asked }
    }

    private static func allWorkSetsDone(in items: [WatchItem], range: ClosedRange<Int>) -> Bool {
        range.allSatisfy { !hasUndoneWorkSet(items[$0]) }
    }

    private static func pendingRateItem(forRestRef ref: String, in state: WatchState) -> WatchItem? {
        if let idx = state.items.firstIndex(where: { $0.sets.contains(where: { $0.u == ref }) }) {
            return pendingRatings(idx, in: state.items).first
        }
        return pendingRatings(state.exi, in: state.items).first
    }

    private static func nextTargetDuringRest(state: WatchState, rateItem: WatchItem?) -> NextTarget? {
        if let rateItem, let idx = state.items.firstIndex(where: { $0.u == rateItem.u }) {
            if let range = supersetRange(for: rateItem, itemCount: state.items.count),
               allWorkSetsDone(in: state.items, range: range) {
                let after = range.upperBound + 1
                if after < state.items.count {
                    return .exercise(name: state.items[after].name)
                }
                return .overall
            }
            if let nextIdx = nextItemAfter(idx, in: state.items) {
                return .exercise(name: state.items[nextIdx].name)
            }
            return .overall
        }
        if let cur = safeItem(state, at: state.exi) {
            let lastRefIdx = state.restRef.flatMap { ref in cur.sets.firstIndex(where: { $0.u == ref }) }
            let loggedWarmup: Bool = {
                guard let ref = state.restRef else { return false }
                for it in state.items {
                    if let s = it.sets.first(where: { $0.u == ref }) {
                        return s.t == "w"
                    }
                }
                return false
            }()
            let setIdx: Int?
            if loggedWarmup {
                if let li = lastRefIdx,
                   let after = cur.sets[(li + 1)...].firstIndex(where: { !$0.done }) {
                    setIdx = after
                } else if let warmIdx = cur.sets.firstIndex(where: { !$0.done && $0.t == "w" }) {
                    setIdx = warmIdx
                } else {
                    setIdx = nextUndoneSetIndex(in: cur)
                }
            } else {
                setIdx = cur.sets.firstIndex(where: { !$0.done && $0.t != "w" })
            }
            if let setIdx {
                return .set(
                    itemName: cur.name,
                    setNumber: setIdx + 1,
                    totalSets: cur.sets.count,
                    isWarmup: cur.sets[setIdx].t == "w"
                )
            }
        }
        if let nextIdx = nextItemAfter(max(0, state.exi), in: state.items) {
            return .exercise(name: state.items[nextIdx].name)
        }
        return .overall
    }

    private static func nextItemAfter(_ idx: Int, in items: [WatchItem]) -> Int? {
        guard !items.isEmpty else { return nil }
        for offset in 1..<items.count {
            let candidate = (idx + offset) % items.count
            if nextUndoneSet(in: items[candidate]) != nil {
                return candidate
            }
        }
        return nil
    }

    private static func lookupFirstSets(_ sets: [String: [WatchFirstSetTuple]], weight: Double) -> [WatchFirstSetTuple]? {
        guard !sets.isEmpty else { return nil }
        let intKey = weight.rounded() == weight ? String(Int(weight)) : nil
        if let k = intKey, let hit = sets[k] { return hit }
        if let hit = sets[String(weight)] { return hit }
        var bestKey: String?
        var bestDiff = Double.greatestFiniteMagnitude
        for k in sets.keys {
            if let parsed = Double(k) {
                let diff = abs(parsed - weight)
                if diff < bestDiff {
                    bestDiff = diff
                    bestKey = k
                }
            }
        }
        return bestKey.flatMap { sets[$0] }
    }

    private static func lookupRamp(_ ramp: [String: [Double]]?, shownWeight: Double) -> [Double]? {
        guard let ramp, !ramp.isEmpty else { return nil }
        let intKey = shownWeight.rounded() == shownWeight ? String(Int(shownWeight)) : nil
        if let k = intKey, let hit = ramp[k] { return hit }
        let rawKey = String(shownWeight)
        if let hit = ramp[rawKey] { return hit }
        for (k, v) in ramp {
            if let parsed = Double(k), abs(parsed - shownWeight) < 0.001 {
                return v
            }
        }
        return nil
    }
}

/// Pure-Foundation outbox send/timeout/retry coordinator with injected transport and sleep.
/// Guarantees `isSending` never stays true, a stalled send resolves false on timeout,
/// and a reply arriving after timeout still marks that command delivered.
public actor WatchOutboxSender {
    public enum SendOutcome: Sendable, Equatable {
        case delivered
        case failed
        case timedOut
    }

    private final class AttemptState: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<SendOutcome, Never>?
        private var timeoutTask: Task<Void, Never>?

        init(_ continuation: CheckedContinuation<SendOutcome, Never>) {
            self.continuation = continuation
        }

        func setTimeoutTask(_ task: Task<Void, Never>) {
            lock.lock()
            let done = (continuation == nil)
            if !done {
                timeoutTask = task
            }
            lock.unlock()
            if done {
                task.cancel()
            }
        }

        @discardableResult
        func tryResume(_ outcome: SendOutcome) -> Bool {
            lock.lock()
            guard let cont = continuation else {
                lock.unlock()
                return false
            }
            continuation = nil
            let task = timeoutTask
            timeoutTask = nil
            lock.unlock()
            task?.cancel()
            cont.resume(returning: outcome)
            return true
        }
    }

    public static let defaultTimeoutNs: UInt64 = 8_000_000_000

    private let timeoutNs: UInt64
    private let peekFirst: @Sendable () async -> WatchCommand?
    private let isReachable: @Sendable () -> Bool
    private let isRetryAllowed: @Sendable () -> Bool
    private let transport: @Sendable (WatchCommand, @escaping @Sendable (Bool) -> Void) -> Void
    private let markDelivered: @Sendable (WatchCommand) async -> Bool
    private let sleep: @Sendable (UInt64) async -> Void
    private let onAttemptFinished: @Sendable (WatchCommand, SendOutcome) async -> Void
    private let onBackoffScheduled: @Sendable (Double) async -> Void

    private var isSending = false
    private var backoffAttempt = 0
    private var backoffTask: Task<Void, Never>?

    public init(
        timeoutNs: UInt64 = WatchOutboxSender.defaultTimeoutNs,
        peekFirst: @escaping @Sendable () async -> WatchCommand?,
        isReachable: @escaping @Sendable () -> Bool,
        isRetryAllowed: @escaping @Sendable () -> Bool = { true },
        transport: @escaping @Sendable (WatchCommand, @escaping @Sendable (Bool) -> Void) -> Void,
        markDelivered: @escaping @Sendable (WatchCommand) async -> Bool,
        sleep: @escaping @Sendable (UInt64) async -> Void = { try? await Task.sleep(nanoseconds: $0) },
        onAttemptFinished: @escaping @Sendable (WatchCommand, SendOutcome) async -> Void = { _, _ in },
        onBackoffScheduled: @escaping @Sendable (Double) async -> Void = { _ in }
    ) {
        self.timeoutNs = timeoutNs
        self.peekFirst = peekFirst
        self.isReachable = isReachable
        self.isRetryAllowed = isRetryAllowed
        self.transport = transport
        self.markDelivered = markDelivered
        self.sleep = sleep
        self.onAttemptFinished = onAttemptFinished
        self.onBackoffScheduled = onBackoffScheduled
    }

    public func currentlySending() -> Bool { isSending }
    public func currentBackoffAttempt() -> Int { backoffAttempt }
    public func hasPendingBackoff() -> Bool { backoffTask != nil }

    public func cancelBackoff() {
        backoffTask?.cancel()
        backoffTask = nil
    }

    public func resetBackoff() {
        backoffAttempt = 0
        cancelBackoff()
    }

    /// Runs one send pass if idle, not waiting on backoff, and reachable.
    /// Returns true if a send pass actually ran.
    @discardableResult
    public func flushNow(ignoreBackoff: Bool = false) async -> Bool {
        if ignoreBackoff {
            cancelBackoff()
        }
        guard !isSending, backoffTask == nil, isReachable() else {
            return false
        }
        isSending = true
        defer { isSending = false }

        while isReachable(), let cmd = await peekFirst() {
            let outcome = await sendOnce(cmd: cmd)
            await onAttemptFinished(cmd, outcome)
            switch outcome {
            case .delivered:
                let removed = await markDelivered(cmd)
                if removed {
                    resetBackoff()
                } else {
                    await scheduleBackoff()
                    return true
                }
            case .failed, .timedOut:
                await scheduleBackoff()
                return true
            }
        }
        return true
    }

    private func sendOnce(cmd: WatchCommand) async -> SendOutcome {
        let timeout = self.timeoutNs
        let sleepFn = self.sleep
        let transportFn = self.transport
        let markFn = self.markDelivered
        let onFinish = self.onAttemptFinished

        return await withCheckedContinuation { continuation in
            let state = AttemptState(continuation)
            let timer = Task {
                await sleepFn(timeout)
                guard !Task.isCancelled else { return }
                state.tryResume(.timedOut)
            }
            state.setTimeoutTask(timer)

            transportFn(cmd) { [weak self] ok in
                if state.tryResume(ok ? .delivered : .failed) {
                    return
                }
                // Late reply after timeout: still mark the command delivered.
                if ok {
                    Task {
                        await onFinish(cmd, .delivered)
                        let removed = await markFn(cmd)
                        if removed, let self {
                            await self.onLateDeliveryCompleted()
                        }
                    }
                }
            }
        }
    }

    private func onLateDeliveryCompleted() async {
        backoffAttempt = 0
        if await peekFirst() == nil {
            cancelBackoff()
        }
    }

    private func scheduleBackoff() async {
        guard isRetryAllowed() else { return }
        backoffTask?.cancel()
        let delaySec = WatchFlow.nextOutboxBackoff(attempt: backoffAttempt)
        backoffAttempt += 1
        await onBackoffScheduled(delaySec)
        let ns = UInt64(max(0.0, delaySec) * 1_000_000_000.0)
        let sleepFn = self.sleep
        backoffTask = Task { [weak self] in
            await sleepFn(ns)
            guard !Task.isCancelled, let self else { return }
            await self.backoffFired()
        }
    }

    private func backoffFired() async {
        backoffTask = nil
        guard isRetryAllowed() else { return }
        if await peekFirst() != nil {
            _ = await flushNow()
        }
    }
}

/// Pure-Foundation state machine for starting a workout day from the watch.
/// All live requests (`days` and `startDay`) go straight over `send`, never through
/// outbox/inbox/application context. A workout state arriving from the iPhone always wins.
public actor WatchStartMachine {
    public enum Phase: Sendable, Equatable {
        case loading
        case list(days: [WatchDay], str: [String: String])
        case closed
        case starting(day: WatchDay)
        case refused(why: String, str: [String: String])
    }

    public enum Request: Sendable, Equatable {
        case days
        case startDay(id: String, reqId: String, atMs: Double)
    }

    private final class ReplyOnce: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<WatchStartResponse, Never>?
        private var timeoutTask: Task<Void, Never>?

        init(_ continuation: CheckedContinuation<WatchStartResponse, Never>) {
            self.continuation = continuation
        }

        func setTimeoutTask(_ task: Task<Void, Never>) {
            lock.lock()
            let done = (continuation == nil)
            if !done {
                timeoutTask = task
            }
            lock.unlock()
            if done {
                task.cancel()
            }
        }

        @discardableResult
        func tryResume(_ response: WatchStartResponse) -> Bool {
            lock.lock()
            guard let cont = continuation else {
                lock.unlock()
                return false
            }
            continuation = nil
            let task = timeoutTask
            timeoutTask = nil
            lock.unlock()
            task?.cancel()
            cont.resume(returning: response)
            return true
        }
    }

    public static let defaultTimeoutNs: UInt64 = 6_000_000_000
    public static let defaultPollIntervalNs: UInt64 = 3_000_000_000
    public static let minAutoDaysIntervalMs: Double = 2_000

    private let timeoutNs: UInt64
    private let pollIntervalNs: UInt64
    private let minAutoDaysIntervalMs: Double
    private let send: @Sendable (Request, @escaping @Sendable (WatchStartResponse) -> Void) -> Void
    private let clock: @Sendable () -> Double
    private let sleep: @Sendable (UInt64) async -> Void
    private let onPhaseChange: @Sendable (Phase) async -> Void

    private var phase: Phase = .loading
    private var lastStrings: [String: String] = [:]
    private var isVisible = true
    private var isActive = true
    private var hasWorkout = false
    private var lastAutoDaysAtMs: Double? = nil
    private var requestToken: UInt64 = 0
    private var inFlightDays = false
    private var inFlightStart = false
    private var pollTask: Task<Void, Never>?

    public init(
        timeoutNs: UInt64 = WatchStartMachine.defaultTimeoutNs,
        pollIntervalNs: UInt64 = WatchStartMachine.defaultPollIntervalNs,
        minAutoDaysIntervalMs: Double = WatchStartMachine.minAutoDaysIntervalMs,
        send: @escaping @Sendable (Request, @escaping @Sendable (WatchStartResponse) -> Void) -> Void,
        clock: @escaping @Sendable () -> Double = { Date().timeIntervalSince1970 * 1000.0 },
        sleep: @escaping @Sendable (UInt64) async -> Void = { try? await Task.sleep(nanoseconds: $0) },
        onPhaseChange: @escaping @Sendable (Phase) async -> Void = { _ in }
    ) {
        self.timeoutNs = timeoutNs
        self.pollIntervalNs = pollIntervalNs
        self.minAutoDaysIntervalMs = minAutoDaysIntervalMs
        self.send = send
        self.clock = clock
        self.sleep = sleep
        self.onPhaseChange = onPhaseChange
    }

    public func currentPhase() -> Phase { phase }
    public func isPolling() -> Bool { pollTask != nil }

    public func setVisible(_ visible: Bool) async {
        isVisible = visible
        if !visible {
            stopPolling()
            return
        }
        hasWorkout = false
        if isActive {
            switch phase {
            case .closed, .refused:
                startPollingIfNeeded()
            case .loading:
                await loadDays()
            default:
                break
            }
        }
    }

    public func setActive(_ active: Bool) async {
        isActive = active
        if !active {
            stopPolling()
            return
        }
        if isVisible && !hasWorkout {
            switch phase {
            case .closed, .refused, .loading:
                await loadDays()
            case .starting:
                startPollingIfNeeded()
            case .list:
                break
            }
        }
    }

    /// Called whenever a workout `WatchState` arrives from the iPhone.
    /// Always wins over the day picker and stops any polling or in-flight reply.
    public func workoutStateArrived() async {
        hasWorkout = true
        requestToken &+= 1
        inFlightDays = false
        inFlightStart = false
        stopPolling()
        await transition(to: .loading)
    }

    public func retry() async {
        await loadDays(force: true)
    }

    public func loadDays(force: Bool = false) async {
        guard isVisible && isActive && !hasWorkout else { return }
        if inFlightDays || inFlightStart { return }
        if !force {
            if let last = lastAutoDaysAtMs, clock() - last < minAutoDaysIntervalMs {
                startPollingIfNeeded()
                return
            }
        }
        stopPolling()
        requestToken &+= 1
        let token = requestToken
        inFlightDays = true
        lastAutoDaysAtMs = clock()
        switch phase {
        case .closed, .refused, .starting:
            // Keep showing the current message during background polling until the answer differs.
            break
        default:
            await transition(to: .loading)
        }
        let reply = await sendWithTimeout(.days)
        guard token == requestToken else { return }
        inFlightDays = false
        switch reply {
        case .days(let items, let str):
            lastStrings = str
            await transition(to: .list(days: items, str: str))
        case .refused(let why):
            if why == "running" {
                // iPhone pushes the running workout state right away; ask again if it gets lost.
                await transition(to: .loading)
                startPollingIfNeeded()
            } else if why == "closed" || why == "off" {
                await transition(to: .closed)
                startPollingIfNeeded()
            } else {
                await transition(to: .refused(why: why, str: lastStrings))
                startPollingIfNeeded()
            }
        case .closed, .failed, .started:
            await transition(to: .closed)
            startPollingIfNeeded()
        }
    }

    /// Sends a live `startDay` request only from `.list`.
    /// Ignores double taps while already `.starting`.
    @discardableResult
    public func startDay(_ day: WatchDay, reqId: String) async -> Bool {
        guard isVisible && isActive && !hasWorkout else { return false }
        guard case .list = phase else { return false }
        stopPolling()
        inFlightDays = false
        requestToken &+= 1
        let token = requestToken
        let atMs = clock()
        inFlightStart = true
        await transition(to: .starting(day: day))
        let reply = await sendWithTimeout(.startDay(id: day.id, reqId: reqId, atMs: atMs))
        guard token == requestToken else { return false }
        inFlightStart = false
        switch reply {
        case .started:
            // Stay on `.starting` until the arriving workout WatchState wins; ask again if it gets lost
            // (the iPhone then answers "running" and pushes it once more).
            startPollingIfNeeded()
            return true
        case .refused(let why):
            if why == "running" {
                await transition(to: .loading)
                startPollingIfNeeded()
            } else if why == "closed" || why == "off" {
                await transition(to: .closed)
                startPollingIfNeeded()
            } else {
                await transition(to: .refused(why: why, str: lastStrings))
                startPollingIfNeeded()
            }
            return false
        case .closed, .failed, .days:
            await transition(to: .closed)
            startPollingIfNeeded()
            return false
        }
    }

    private func transition(to next: Phase) async {
        guard phase != next else { return }
        phase = next
        await onPhaseChange(next)
    }

    private func stopPolling() {
        pollTask?.cancel()
        pollTask = nil
    }

    /// Closed, refused, or waiting for a workout state that may have been lost.
    private var canPoll: Bool {
        if hasWorkout { return false }
        switch phase {
        case .closed, .loading, .starting, .refused: return true
        case .list: return false
        }
    }

    private func startPollingIfNeeded() {
        guard isVisible && isActive && !hasWorkout, canPoll, pollTask == nil else { return }
        let interval = self.pollIntervalNs
        let sleepFn = self.sleep
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                await sleepFn(interval)
                guard !Task.isCancelled, let self else { return }
                await self.pollTick()
            }
        }
    }

    private func pollTick() async {
        pollTask = nil
        guard isVisible && isActive && !hasWorkout, canPoll else { return }
        await loadDays(force: false)
    }

    private func sendWithTimeout(_ req: Request) async -> WatchStartResponse {
        let timeout = self.timeoutNs
        let sleepFn = self.sleep
        let sendFn = self.send
        return await withCheckedContinuation { continuation in
            let once = ReplyOnce(continuation)
            let timer = Task {
                await sleepFn(timeout)
                guard !Task.isCancelled else { return }
                once.tryResume(.closed)
            }
            once.setTimeoutTask(timer)
            sendFn(req) { response in
                once.tryResume(response)
            }
        }
    }
}
