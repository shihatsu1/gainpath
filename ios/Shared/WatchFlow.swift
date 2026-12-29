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
        case onPhone(item: WatchItem?)
        case set(item: WatchItem, set: WatchSet)
        case rest(until: Double, ref: String, rate: WatchItem?, next: NextTarget?)
        case rate(item: WatchItem)
        case overall
        case finished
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
            reps = min(max(0, newReps), 100)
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

        // Newer reset generation wipes state, outbox, overlay and ended markers.
        // Keep `src` and `lastN` so command numbers are never reused.
        if envelope.gen > current.meta.gen {
            next.meta.gen = envelope.gen
            next.meta.confirmedWid = nil
            next.meta.endedWid = nil
            next.meta.endedHow = nil
            next.state = nil
            next.outbox = []
            next.overlay = []
            didResetSession = true
        }

        // Apply `ended` before `state` so a workout that ended can never be resurrected by the same envelope.
        if let ended = envelope.ended, !ended.wid.isEmpty {
            let wasCurrent = (next.state?.wid == ended.wid)
            next.meta.endedWid = ended.wid
            next.meta.endedHow = ended.how
            if ended.how == "saved" {
                next.meta.confirmedWid = ended.wid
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
                let alreadyEnded = !incoming.wid.isEmpty && incoming.wid == next.meta.endedWid
                if !alreadyEnded {
                    if let existing = next.state, !existing.wid.isEmpty, existing.wid != incoming.wid {
                        didChangeWorkoutWid = true
                    }
                    next.state = incoming
                    next.overlay = trimOverlay(next.overlay, state: incoming, src: next.meta.src)
                }
            case .unsupportedVersion:
                unsupportedVersion = true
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

        return EnvelopeApplyResult(
            store: next,
            accepted: true,
            didResetSession: didResetSession,
            didEndCurrent: didEndCurrent,
            didChangeWorkoutWid: didChangeWorkoutWid,
            unsupportedVersion: unsupportedVersion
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

        // Move any expired rest forward to command time before applying the command.
        if let end = s.restEnd, end <= cmd.at {
            s.restEnd = nil
            s.restRef = nil
            s.restTotal = nil
        }

        switch cmd.kind {
        case "log":
            applyLog(&s, cmd: cmd)
        case "rate":
            applyRate(&s, cmd: cmd)
        case "skip":
            if let ref = cmd.ref, s.restRef == ref {
                s.restEnd = nil
                s.restRef = nil
                s.restTotal = nil
            }
        case "add":
            if let ref = cmd.ref, s.restRef == ref, let end = s.restEnd {
                let secs = cmd.secs ?? 15
                if secs.isFinite && secs > 0 {
                    s.restEnd = end + secs * 1000.0
                    s.restTotal = (s.restTotal ?? 0) + secs
                }
            }
        case "finish":
            s.finished = true
            s.pending = false
            s.restEnd = nil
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
        if state.block == "phone" {
            return .onPhone(item: safeItem(state, at: state.exi))
        }
        if state.pending {
            return .overall
        }

        // Active rest timer?
        if let end = state.restEnd, let ref = state.restRef, end > now {
            let rateItem = pendingRateItem(forRestRef: ref, in: state)
            let next = nextTargetDuringRest(state: state, rateItem: rateItem)
            return .rest(until: end, ref: ref, rate: rateItem, next: next)
        }

        // If current item belongs to a superset and all work sets in the group are done,
        // rate every unrated item in the group in order before moving past the group.
        if let cur = safeItem(state, at: state.exi), let range = supersetRange(for: cur, itemCount: state.items.count) {
            if allWorkSetsDone(in: state.items, range: range) {
                for idx in range {
                    if state.items[idx].feel == nil {
                        return .rate(item: state.items[idx])
                    }
                }
            }
        }

        // Current item screen if it still has undone sets or needs a rating.
        if let cur = safeItem(state, at: state.exi) {
            if let set = nextUndoneSet(in: cur) {
                if cur.phoneOnly || cur.setup {
                    return .onPhone(item: cur)
                }
                return .set(item: cur, set: set)
            }
            if cur.feel == nil {
                return .rate(item: cur)
            }
        }

        // Otherwise search forward (then wrap around) for any remaining work or unrated item.
        let count = state.items.count
        for offset in 1...count {
            let idx = (max(0, state.exi) + offset) % count
            let item = state.items[idx]
            if let set = nextUndoneSet(in: item) {
                if item.phoneOnly || item.setup {
                    return .onPhone(item: item)
                }
                return .set(item: item, set: set)
            }
            if item.feel == nil {
                return .rate(item: item)
            }
        }

        return .overall
    }

    /// Index of the next undone set: first undone after the last done one, else first undone.
    public static func nextUndoneSetIndex(in item: WatchItem) -> Int? {
        if let lastDone = item.sets.lastIndex(where: { $0.done }) {
            if let after = item.sets[(lastDone + 1)...].firstIndex(where: { !$0.done }) {
                return after
            }
        }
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

        let oldW = s.items[ii].sets[si].w
        let oldR = s.items[ii].sets[si].r
        let convertedW = cmd.w.map { Self.convertWeight($0, from: cmd.unit, to: s.unit) }
        let newW = convertedW ?? oldW
        let newR = cmd.r ?? oldR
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
            // Copy changed w / r to later undone sets of the same type in that item.
            if wChanged {
                for j in (si + 1)..<s.items[ii].sets.count {
                    if s.items[ii].sets[j].t == setType && !s.items[ii].sets[j].done {
                        s.items[ii].sets[j].w = newW
                    }
                }
            }
            if rChanged {
                for j in (si + 1)..<s.items[ii].sets.count {
                    if s.items[ii].sets[j].t == setType && !s.items[ii].sets[j].done {
                        s.items[ii].sets[j].r = newR
                    }
                }
            }
        }

        // Superset navigation & rest rules: every non-warm-up set counts (work and drop sets).
        if let range = supersetRange(for: s.items[ii], itemCount: s.items.count), setType != "w" {
            // Next item in the group with an undone work set -> go there, no rest.
            if ii + 1 <= range.upperBound,
               let nextInGroup = ((ii + 1)...range.upperBound).first(where: { hasUndoneWorkSet(s.items[$0]) }) {
                s.exi = nextInGroup
                s.restEnd = nil
                s.restRef = nil
                s.restTotal = nil
                return
            }
            // Else first item in the group with an undone work set -> rest, then that item.
            if let firstInGroup = range.first(where: { hasUndoneWorkSet(s.items[$0]) }) {
                s.exi = firstInGroup
                let secs = max(0, s.rest.work)
                if secs > 0 {
                    s.restRef = setU
                    s.restTotal = secs
                    s.restEnd = cmd.at + secs * 1000.0
                } else {
                    s.restEnd = nil
                    s.restRef = nil
                    s.restTotal = nil
                }
                return
            }
            // Else all work sets in the group are done: no rest, rate unrated items in order, then item after group.
            s.restEnd = nil
            s.restRef = nil
            s.restTotal = nil
            if range.contains(where: { s.items[$0].feel == nil }) {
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
            s.restTotal = secs
            s.restEnd = cmd.at + secs * 1000.0
        } else {
            s.restEnd = nil
            s.restRef = nil
            s.restTotal = nil
        }
    }

    private static func applyRate(_ s: inout WatchState, cmd: WatchCommand) {
        guard let itemU = cmd.item,
              let feel = cmd.feel,
              let ii = s.items.firstIndex(where: { $0.u == itemU }) else {
            return
        }
        s.items[ii].feel = feel

        // A running rest goes on after the rating, as on the iPhone; it then names the next exercise.

        // Advance exi to the next unrated item in the group (if superset) or the next undone/unrated item.
        if let range = supersetRange(for: s.items[ii], itemCount: s.items.count),
           allWorkSetsDone(in: s.items, range: range) {
            if let nextUnrated = range.first(where: { s.items[$0].feel == nil }) {
                s.exi = nextUnrated
                return
            }
            if range.upperBound + 1 < s.items.count {
                s.exi = range.upperBound + 1
                return
            }
        }

        if s.items[ii].sets.allSatisfy({ $0.done }) {
            let count = s.items.count
            for offset in 1..<count {
                let idx = (ii + offset) % count
                if nextUndoneSet(in: s.items[idx]) != nil || s.items[idx].feel == nil {
                    s.exi = idx
                    break
                }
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

    private static func hasUndoneWorkSet(_ item: WatchItem) -> Bool {
        item.sets.contains { $0.t != "w" && !$0.done }
    }

    private static func allWorkSetsDone(in items: [WatchItem], range: ClosedRange<Int>) -> Bool {
        range.allSatisfy { !hasUndoneWorkSet(items[$0]) }
    }

    private static func pendingRateItem(forRestRef ref: String, in state: WatchState) -> WatchItem? {
        guard let item = state.items.first(where: { $0.sets.contains(where: { $0.u == ref }) }) else {
            return nil
        }
        if item.sets.allSatisfy({ $0.done }) && item.feel == nil {
            return item
        }
        return nil
    }

    private static func nextTargetDuringRest(state: WatchState, rateItem: WatchItem?) -> NextTarget? {
        if let rateItem, let idx = state.items.firstIndex(where: { $0.u == rateItem.u }) {
            if let nextIdx = nextItemAfter(idx, in: state.items) {
                return .exercise(name: state.items[nextIdx].name)
            }
            return .overall
        }
        if let cur = safeItem(state, at: state.exi), let setIdx = nextUndoneSetIndex(in: cur) {
            return .set(
                itemName: cur.name,
                setNumber: setIdx + 1,
                totalSets: cur.sets.count,
                isWarmup: cur.sets[setIdx].t == "w"
            )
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
            if nextUndoneSet(in: items[candidate]) != nil || items[candidate].feel == nil {
                return candidate
            }
        }
        return nil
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
