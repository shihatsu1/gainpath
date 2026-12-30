import Foundation

/// Pure-Foundation protocol models shared by the watch app and host tests.
/// Keep this file free of Apple-only frameworks beyond Foundation.

public struct WatchDone: Codable, Sendable, Equatable {
    public var src: String
    public var n: Int

    public init(src: String = "", n: Int = 0) {
        self.src = src
        self.n = n
    }

    private enum CodingKeys: String, CodingKey {
        case src, n
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.src = (try? c.decode(String.self, forKey: .src)) ?? ""
        self.n = Self.decodeInt(c, forKey: .n) ?? 0
    }

    fileprivate static func decodeInt<K: CodingKey>(_ c: KeyedDecodingContainer<K>, forKey key: K) -> Int? {
        if let v = try? c.decode(Int.self, forKey: key) { return v }
        if let d = try? c.decode(Double.self, forKey: key), d.isFinite { return Int(d) }
        return nil
    }

    fileprivate static func decodeInt64<K: CodingKey>(_ c: KeyedDecodingContainer<K>, forKey key: K) -> Int64? {
        if let v = try? c.decode(Int64.self, forKey: key) { return v }
        if let v = try? c.decode(Int.self, forKey: key) { return Int64(v) }
        if let d = try? c.decode(Double.self, forKey: key), d.isFinite { return Int64(d) }
        return nil
    }
}

public struct WatchRestConfig: Codable, Sendable, Equatable {
    public var work: Double
    public var warm: Double

    public init(work: Double = 90, warm: Double = 60) {
        self.work = work
        self.warm = warm
    }

    private enum CodingKeys: String, CodingKey {
        case work, warm
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.work = (try? c.decode(Double.self, forKey: .work)) ?? 90
        self.warm = (try? c.decode(Double.self, forKey: .warm)) ?? 60
    }
}

public struct WatchSet: Codable, Sendable, Equatable {
    public var u: String
    /// "w" warm-up, "x" work, "d" drop
    public var t: String
    /// Stored weight (machine base included).
    public var w: Double
    public var r: Int
    public var done: Bool
    public var label: String?
    /// Ready-made weight text for bodyweight sets.
    public var wl: String?

    public init(
        u: String,
        t: String = "x",
        w: Double = 0,
        r: Int = 0,
        done: Bool = false,
        label: String? = nil,
        wl: String? = nil
    ) {
        self.u = u
        self.t = t
        self.w = w
        self.r = r
        self.done = done
        self.label = label
        self.wl = wl
    }

    private enum CodingKeys: String, CodingKey {
        case u, t, w, r, done, label, wl
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.u = (try? c.decode(String.self, forKey: .u)) ?? ""
        self.t = (try? c.decode(String.self, forKey: .t)) ?? "x"
        self.w = (try? c.decode(Double.self, forKey: .w)) ?? 0
        self.r = WatchDone.decodeInt(c, forKey: .r) ?? 0
        self.done = (try? c.decode(Bool.self, forKey: .done)) ?? false
        self.label = try? c.decodeIfPresent(String.self, forKey: .label)
        self.wl = try? c.decodeIfPresent(String.self, forKey: .wl)
    }
}

public struct WatchMachineAsk: Codable, Sendable, Equatable {
    public var k: String
    public var name: String

    public init(k: String, name: String) {
        self.k = k
        self.name = name
    }

    private enum CodingKeys: String, CodingKey {
        case k, name
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.k = (try? c.decode(String.self, forKey: .k)) ?? ""
        self.name = (try? c.decode(String.self, forKey: .name)) ?? self.k
    }
}

public struct WatchFirstSetTuple: Codable, Sendable, Equatable {
    public var t: String
    public var w: Double
    public var r: Int

    public init(t: String = "x", w: Double = 0, r: Int = 0) {
        self.t = t
        self.w = w
        self.r = r
    }

    public init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        self.t = (try? c.decode(String.self)) ?? "x"
        if let dw = try? c.decode(Double.self) {
            self.w = dw
        } else if let iw = try? c.decode(Int.self) {
            self.w = Double(iw)
        } else {
            self.w = 0
        }
        if let ir = try? c.decode(Int.self) {
            self.r = ir
        } else if let dr = try? c.decode(Double.self), dr.isFinite {
            self.r = Int(dr)
        } else {
            self.r = 0
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.unkeyedContainer()
        try c.encode(t)
        try c.encode(w)
        try c.encode(r)
    }
}

public struct WatchFirstSetup: Codable, Sendable, Equatable {
    public var def: Double
    public var opts: [Double]
    public var sets: [String: [WatchFirstSetTuple]]

    public init(def: Double = 0, opts: [Double] = [], sets: [String: [WatchFirstSetTuple]] = [:]) {
        self.def = def
        self.opts = opts
        self.sets = sets
    }

    private enum CodingKeys: String, CodingKey {
        case def, opts, sets
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.def = (try? c.decode(Double.self, forKey: .def)) ?? 0
        self.opts = (try? c.decode([Double].self, forKey: .opts)) ?? []
        self.sets = (try? c.decode([String: [WatchFirstSetTuple]].self, forKey: .sets)) ?? [:]
    }
}

public struct WatchHoldTimer: Codable, Sendable, Equatable {
    public var wid: String
    public var set: String
    /// Unique identifier for this hold attempt (created by the device that starts it).
    public var holdId: String?
    /// Epoch ms when current running segment started, nil when paused/stopped/idle.
    public var startedAt: Double?
    /// Accumulated milliseconds held prior to the current running segment (paused/running).
    public var heldMs: Double?
    /// True when paused by the hold's own Pause button (offering Continue / Log / Reset).
    public var paused: Bool
    /// Whole seconds (>= 1) when stopped (legacy), nil when running/paused/idle.
    public var secs: Int?
    /// Countdown target in seconds (nil in older stored timers).
    public var target: Int?
    /// True once the best-time haptic fired for this hold attempt.
    public var bestAlerted: Bool
    /// Selected display weight for weighted holds (nil for bodyweight).
    public var weight: Double?
    /// Unit of `weight` ("kg" or "lbs").
    public var unit: String?

    public init(
        wid: String,
        set: String,
        holdId: String? = nil,
        startedAt: Double? = nil,
        heldMs: Double? = nil,
        paused: Bool = false,
        secs: Int? = nil,
        target: Int? = nil,
        bestAlerted: Bool = false,
        weight: Double? = nil,
        unit: String? = nil
    ) {
        self.wid = wid
        self.set = set
        self.holdId = holdId
        self.startedAt = startedAt
        self.heldMs = heldMs
        self.paused = paused
        self.secs = secs
        self.target = target
        self.bestAlerted = bestAlerted
        self.weight = weight
        self.unit = unit
    }

    private enum CodingKeys: String, CodingKey {
        case wid, set, holdId, startedAt, heldMs, paused, secs, target, bestAlerted, weight, unit
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.wid = (try? c.decode(String.self, forKey: .wid)) ?? ""
        self.set = (try? c.decode(String.self, forKey: .set)) ?? ""
        self.holdId = try? c.decodeIfPresent(String.self, forKey: .holdId)
        self.startedAt = try? c.decodeIfPresent(Double.self, forKey: .startedAt)
        self.heldMs = try? c.decodeIfPresent(Double.self, forKey: .heldMs)
        self.paused = (try? c.decode(Bool.self, forKey: .paused)) ?? false
        self.secs = WatchDone.decodeInt(c, forKey: .secs)
        self.target = WatchDone.decodeInt(c, forKey: .target)
        self.bestAlerted = (try? c.decode(Bool.self, forKey: .bestAlerted)) ?? false
        self.weight = try? c.decodeIfPresent(Double.self, forKey: .weight)
        self.unit = try? c.decodeIfPresent(String.self, forKey: .unit)
    }
}

public struct WatchItem: Codable, Sendable, Equatable {
    public var u: String
    public var name: String
    public var note: String?
    public var phoneOnly: Bool
    public var hold: Bool
    /// Countdown target in seconds (holds only), nil if not provided.
    public var target: Int?
    /// Personal best hold time in seconds (holds only), nil if unknown.
    public var best: Int?
    public var bw: Bool
    public var pyr: Bool
    /// Map of "<first shown weight>" -> [shown weights of later work sets].
    public var ramp: [String: [Double]]?
    public var setup: Bool
    public var first: WatchFirstSetup?
    public var base: Double
    /// nil | "easy" | "good" | "hard" | "max"
    public var feel: String?
    /// True once the exercise's rating question was answered or skipped.
    public var asked: Bool
    /// True when the exercise never asks for a reps-left rating (e.g. mobility).
    public var noRate: Bool
    public var g: Int?
    public var ge: Int?
    /// Display weights the watch may step through; empty = weight cannot be changed on the watch.
    public var opts: [Double]
    public var sets: [WatchSet]

    public init(
        u: String,
        name: String,
        note: String? = nil,
        phoneOnly: Bool = false,
        hold: Bool = false,
        target: Int? = nil,
        best: Int? = nil,
        bw: Bool = false,
        pyr: Bool = false,
        ramp: [String: [Double]]? = nil,
        setup: Bool = false,
        first: WatchFirstSetup? = nil,
        base: Double = 0,
        feel: String? = nil,
        asked: Bool = false,
        noRate: Bool = false,
        g: Int? = nil,
        ge: Int? = nil,
        opts: [Double] = [],
        sets: [WatchSet] = []
    ) {
        self.u = u
        self.name = name
        self.note = note
        self.phoneOnly = phoneOnly
        self.hold = hold
        self.target = target
        self.best = best
        self.bw = bw
        self.pyr = pyr
        self.ramp = ramp
        self.setup = setup
        self.first = first
        self.base = base
        self.feel = feel
        self.asked = asked
        self.noRate = noRate
        self.g = g
        self.ge = ge
        self.opts = opts
        self.sets = sets
    }

    private enum CodingKeys: String, CodingKey {
        case u, name, note, phoneOnly, hold, target, best, bw, pyr, ramp, setup, first, base, feel, asked, noRate, g, ge, opts, sets
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.u = (try? c.decode(String.self, forKey: .u)) ?? ""
        self.name = (try? c.decode(String.self, forKey: .name)) ?? ""
        self.note = try? c.decodeIfPresent(String.self, forKey: .note)
        self.phoneOnly = (try? c.decode(Bool.self, forKey: .phoneOnly)) ?? false
        self.hold = (try? c.decode(Bool.self, forKey: .hold)) ?? false
        self.target = WatchDone.decodeInt(c, forKey: .target)
        self.best = WatchDone.decodeInt(c, forKey: .best)
        self.bw = (try? c.decode(Bool.self, forKey: .bw)) ?? false
        self.pyr = (try? c.decode(Bool.self, forKey: .pyr)) ?? false
        self.ramp = try? c.decodeIfPresent([String: [Double]].self, forKey: .ramp)
        self.setup = (try? c.decode(Bool.self, forKey: .setup)) ?? false
        self.first = try? c.decodeIfPresent(WatchFirstSetup.self, forKey: .first)
        self.base = (try? c.decode(Double.self, forKey: .base)) ?? 0
        self.feel = try? c.decodeIfPresent(String.self, forKey: .feel)
        self.asked = (try? c.decode(Bool.self, forKey: .asked)) ?? (self.feel != nil)
        self.noRate = (try? c.decode(Bool.self, forKey: .noRate)) ?? false
        self.g = WatchDone.decodeInt(c, forKey: .g)
        self.ge = WatchDone.decodeInt(c, forKey: .ge)
        self.opts = (try? c.decode([Double].self, forKey: .opts)) ?? []
        self.sets = (try? c.decode([WatchSet].self, forKey: .sets)) ?? []
    }
}

public struct WatchState: Codable, Sendable, Equatable {
    public static let supportedVersion = 2

    public var v: Int
    public var wid: String
    public var rev: Int
    public var startedAt: Double
    public var paused: Bool
    public var pausedAt: Double?
    public var pausedMs: Double
    public var unit: String
    public var exi: Int
    /// nil | "phone"
    public var block: String?
    /// Set id currently being held on the iPhone (nil when no hold is active on the iPhone).
    public var holdSet: String?
    /// Unique identifier for the active hold attempt on the iPhone.
    public var holdId: String?
    /// Epoch ms when the current running hold segment started (nil when paused or no hold is active).
    public var holdStart: Double?
    /// Target duration in seconds of the active hold (nil when no hold is active).
    public var holdTarget: Int?
    /// True when the active hold was paused by its own Pause button.
    public var holdPaused: Bool
    /// Accumulated milliseconds held so far on the active hold.
    public var holdHeldMs: Double?
    public var restRef: String?
    /// Start time of the current rest instance in epoch milliseconds.
    public var restStart: Double?
    /// Absolute end time in epoch milliseconds.
    public var restEnd: Double?
    /// Total rest length in seconds.
    public var restTotal: Double?
    public var pending: Bool
    public var health: Bool
    public var done: WatchDone
    public var ask: [WatchMachineAsk]
    public var rest: WatchRestConfig
    public var str: [String: String]
    public var items: [WatchItem]
    /// Local overlay flag set when a `finish` command has been applied on the watch.
    /// Not part of the iPhone -> watch wire format.
    public var finished: Bool
    /// Local overlay flag set after the last `ask` machine weight is answered on the watch.
    /// Not part of the iPhone -> watch wire format.
    public var waitingBase: Bool
    /// Local overlay flag set when a `cancel` command has been applied on the watch.
    /// Not part of the iPhone -> watch wire format.
    public var cancelled: Bool

    public init(
        v: Int = WatchState.supportedVersion,
        wid: String = "",
        rev: Int = 0,
        startedAt: Double = 0,
        paused: Bool = false,
        pausedAt: Double? = nil,
        pausedMs: Double = 0,
        unit: String = "kg",
        exi: Int = 0,
        block: String? = nil,
        holdSet: String? = nil,
        holdId: String? = nil,
        holdStart: Double? = nil,
        holdTarget: Int? = nil,
        holdPaused: Bool = false,
        holdHeldMs: Double? = nil,
        restRef: String? = nil,
        restStart: Double? = nil,
        restEnd: Double? = nil,
        restTotal: Double? = nil,
        pending: Bool = false,
        health: Bool = false,
        done: WatchDone = WatchDone(),
        ask: [WatchMachineAsk] = [],
        rest: WatchRestConfig = WatchRestConfig(),
        str: [String: String] = [:],
        items: [WatchItem] = [],
        finished: Bool = false,
        waitingBase: Bool = false,
        cancelled: Bool = false
    ) {
        self.v = v
        self.wid = wid
        self.rev = rev
        self.startedAt = startedAt
        self.paused = paused
        self.pausedAt = pausedAt
        self.pausedMs = pausedMs
        self.unit = unit
        self.exi = exi
        self.block = block
        self.holdSet = holdSet
        self.holdId = holdId
        self.holdStart = holdStart
        self.holdTarget = holdTarget
        self.holdPaused = holdPaused
        self.holdHeldMs = holdHeldMs
        self.restRef = restRef
        self.restStart = restStart
        self.restEnd = restEnd
        self.restTotal = restTotal
        self.pending = pending
        self.health = health
        self.done = done
        self.ask = ask
        self.rest = rest
        self.str = str
        self.items = items
        self.finished = finished
        self.waitingBase = waitingBase
        self.cancelled = cancelled
    }

    private enum CodingKeys: String, CodingKey {
        case v, wid, rev, startedAt, paused, pausedAt, pausedMs, unit, exi, block, holdSet, holdId, holdStart, holdTarget, holdPaused, holdHeldMs, restRef, restStart, restEnd, restTotal, pending, health, done, ask, rest, str, items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.v = WatchDone.decodeInt(c, forKey: .v) ?? 0
        self.wid = (try? c.decode(String.self, forKey: .wid)) ?? ""
        self.rev = WatchDone.decodeInt(c, forKey: .rev) ?? 0
        self.startedAt = (try? c.decode(Double.self, forKey: .startedAt)) ?? 0
        self.paused = (try? c.decode(Bool.self, forKey: .paused)) ?? false
        self.pausedAt = try? c.decodeIfPresent(Double.self, forKey: .pausedAt)
        self.pausedMs = (try? c.decode(Double.self, forKey: .pausedMs)) ?? 0
        self.unit = (try? c.decode(String.self, forKey: .unit)) ?? "kg"
        self.exi = WatchDone.decodeInt(c, forKey: .exi) ?? 0
        self.block = try? c.decodeIfPresent(String.self, forKey: .block)
        self.holdSet = try? c.decodeIfPresent(String.self, forKey: .holdSet)
        self.holdId = try? c.decodeIfPresent(String.self, forKey: .holdId)
        self.holdStart = try? c.decodeIfPresent(Double.self, forKey: .holdStart)
        self.holdTarget = WatchDone.decodeInt(c, forKey: .holdTarget)
        self.holdPaused = (try? c.decode(Bool.self, forKey: .holdPaused)) ?? false
        self.holdHeldMs = try? c.decodeIfPresent(Double.self, forKey: .holdHeldMs)
        self.restRef = try? c.decodeIfPresent(String.self, forKey: .restRef)
        self.restStart = try? c.decodeIfPresent(Double.self, forKey: .restStart)
        self.restEnd = try? c.decodeIfPresent(Double.self, forKey: .restEnd)
        self.restTotal = try? c.decodeIfPresent(Double.self, forKey: .restTotal)
        self.pending = (try? c.decode(Bool.self, forKey: .pending)) ?? false
        self.health = (try? c.decode(Bool.self, forKey: .health)) ?? false
        self.done = (try? c.decode(WatchDone.self, forKey: .done)) ?? WatchDone()
        self.ask = (try? c.decode([WatchMachineAsk].self, forKey: .ask)) ?? []
        self.rest = (try? c.decode(WatchRestConfig.self, forKey: .rest)) ?? WatchRestConfig()
        self.str = (try? c.decode([String: String].self, forKey: .str)) ?? [:]
        self.items = (try? c.decode([WatchItem].self, forKey: .items)) ?? []
        self.finished = false
        self.waitingBase = false
        self.cancelled = false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(v, forKey: .v)
        try c.encode(wid, forKey: .wid)
        try c.encode(rev, forKey: .rev)
        try c.encode(startedAt, forKey: .startedAt)
        try c.encode(paused, forKey: .paused)
        try c.encodeIfPresent(pausedAt, forKey: .pausedAt)
        try c.encode(pausedMs, forKey: .pausedMs)
        try c.encode(unit, forKey: .unit)
        try c.encode(exi, forKey: .exi)
        try c.encodeIfPresent(block, forKey: .block)
        try c.encodeIfPresent(holdSet, forKey: .holdSet)
        try c.encodeIfPresent(holdId, forKey: .holdId)
        try c.encodeIfPresent(holdStart, forKey: .holdStart)
        try c.encodeIfPresent(holdTarget, forKey: .holdTarget)
        if holdPaused { try c.encode(holdPaused, forKey: .holdPaused) }
        try c.encodeIfPresent(holdHeldMs, forKey: .holdHeldMs)
        try c.encodeIfPresent(restRef, forKey: .restRef)
        try c.encodeIfPresent(restStart, forKey: .restStart)
        try c.encodeIfPresent(restEnd, forKey: .restEnd)
        try c.encodeIfPresent(restTotal, forKey: .restTotal)
        try c.encode(pending, forKey: .pending)
        try c.encode(health, forKey: .health)
        try c.encode(done, forKey: .done)
        try c.encode(ask, forKey: .ask)
        try c.encode(rest, forKey: .rest)
        try c.encode(str, forKey: .str)
        try c.encode(items, forKey: .items)
    }

    public enum DecodeResult: Sendable, Equatable {
        case ok(WatchState)
        case unsupportedVersion(Int, message: String)
        case invalid
    }

    /// Tolerantly decodes a WatchState payload and checks protocol version `v`.
    public static func decode(from data: Data) -> DecodeResult {
        guard let decoded = try? JSONDecoder().decode(WatchState.self, from: data) else {
            return .invalid
        }
        guard decoded.v == supportedVersion else {
            return .unsupportedVersion(decoded.v, message: "update GainPath")
        }
        return .ok(decoded)
    }
}

public struct WatchCommand: Codable, Sendable, Equatable {
    public var id: String
    public var src: String
    public var n: Int
    public var wid: String
    /// Tap time in epoch milliseconds.
    public var at: Double
    /// "log" | "rate" | "skip" | "add" | "first" | "base" | "finish" | "pause" | "resume" | "cancel" | "holdStart" | "holdPause" | "holdResume" | "holdReset" | "holdStop"
    public var kind: String
    public var unit: String
    /// Reset generation issued by the iPhone.
    public var gen: Int64?

    // log / rate / first / holdStart
    public var item: String?
    // base
    public var k: String?
    // log / holdStart / holdStop
    public var set: String?
    public var holdId: String?
    public var w: Double?
    public var r: Int?
    public var tgt: Int?
    public var target: Int?
    // rate / finish
    public var feel: String?
    // skip / add
    public var ref: String?
    public var secs: Double?
    // finish
    public var kcal: Double?
    /// Local-only snapshot of the set list shown by the watch first-weight picker.
    /// Never encoded or sent to the iPhone (`first {item,w}` stays unchanged).
    public var localFirstSets: [WatchFirstSetTuple]?

    public init(
        id: String,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        kind: String,
        unit: String,
        gen: Int64? = nil,
        item: String? = nil,
        k: String? = nil,
        set: String? = nil,
        holdId: String? = nil,
        w: Double? = nil,
        r: Int? = nil,
        tgt: Int? = nil,
        target: Int? = nil,
        feel: String? = nil,
        ref: String? = nil,
        secs: Double? = nil,
        kcal: Double? = nil,
        localFirstSets: [WatchFirstSetTuple]? = nil
    ) {
        self.id = id
        self.src = src
        self.n = n
        self.wid = wid
        self.at = at
        self.kind = kind
        self.unit = unit
        self.gen = gen
        self.item = item
        self.k = k
        self.set = set
        self.holdId = holdId
        self.w = w
        self.r = r
        self.tgt = tgt
        self.target = target
        self.feel = feel
        self.ref = ref
        self.secs = secs
        self.kcal = kcal
        self.localFirstSets = localFirstSets
    }

    private enum CodingKeys: String, CodingKey {
        case id, src, n, wid, at, kind, unit, gen, item, k, set, holdId, w, r, tgt, target, feel, ref, secs, kcal
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? ""
        self.src = (try? c.decode(String.self, forKey: .src)) ?? ""
        self.n = WatchDone.decodeInt(c, forKey: .n) ?? 0
        self.wid = (try? c.decode(String.self, forKey: .wid)) ?? ""
        self.at = (try? c.decode(Double.self, forKey: .at)) ?? 0
        self.kind = (try? c.decode(String.self, forKey: .kind)) ?? ""
        self.unit = (try? c.decode(String.self, forKey: .unit)) ?? "kg"
        self.gen = WatchDone.decodeInt64(c, forKey: .gen)
        self.item = try? c.decodeIfPresent(String.self, forKey: .item)
        self.k = try? c.decodeIfPresent(String.self, forKey: .k)
        self.set = try? c.decodeIfPresent(String.self, forKey: .set)
        self.holdId = try? c.decodeIfPresent(String.self, forKey: .holdId)
        self.w = try? c.decodeIfPresent(Double.self, forKey: .w)
        self.r = WatchDone.decodeInt(c, forKey: .r)
        self.tgt = WatchDone.decodeInt(c, forKey: .tgt)
        self.target = WatchDone.decodeInt(c, forKey: .target)
        self.feel = try? c.decodeIfPresent(String.self, forKey: .feel)
        self.ref = try? c.decodeIfPresent(String.self, forKey: .ref)
        self.secs = try? c.decodeIfPresent(Double.self, forKey: .secs)
        self.kcal = try? c.decodeIfPresent(Double.self, forKey: .kcal)
        self.localFirstSets = nil
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(src, forKey: .src)
        try c.encode(n, forKey: .n)
        try c.encode(wid, forKey: .wid)
        try c.encode(at, forKey: .at)
        try c.encode(kind, forKey: .kind)
        try c.encode(unit, forKey: .unit)
        try c.encodeIfPresent(gen, forKey: .gen)
        try c.encodeIfPresent(item, forKey: .item)
        try c.encodeIfPresent(k, forKey: .k)
        try c.encodeIfPresent(set, forKey: .set)
        try c.encodeIfPresent(holdId, forKey: .holdId)
        try c.encodeIfPresent(w, forKey: .w)
        try c.encodeIfPresent(r, forKey: .r)
        try c.encodeIfPresent(tgt, forKey: .tgt)
        try c.encodeIfPresent(target, forKey: .target)
        try c.encodeIfPresent(feel, forKey: .feel)
        try c.encodeIfPresent(ref, forKey: .ref)
        try c.encodeIfPresent(secs, forKey: .secs)
        // kcal is kept decodable for older commands only, never stored.
    }

    public func toDictionary() -> [String: Any] {
        var dict: [String: Any] = [
            "id": id,
            "src": src,
            "n": n,
            "wid": wid,
            "at": at,
            "kind": kind,
            "unit": unit
        ]
        if let gen { dict["gen"] = NSNumber(value: gen) }
        if let item { dict["item"] = item }
        if let k { dict["k"] = k }
        if let set { dict["set"] = set }
        if let holdId { dict["holdId"] = holdId }
        if let w { dict["w"] = w }
        if let r { dict["r"] = r }
        if let tgt { dict["tgt"] = tgt }
        if let target { dict["target"] = target }
        if let feel { dict["feel"] = feel }
        if let ref { dict["ref"] = ref }
        if let secs { dict["secs"] = secs }
        // kcal is kept decodable for older commands only, never sent.
        return dict
    }

    public static func holdStart(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        item: String,
        set: String,
        holdId: String? = nil,
        target: Int,
        w: Double? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "holdStart", unit: unit, gen: gen, item: item, set: set, holdId: holdId, w: w, target: target)
    }

    public static func holdPause(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        set: String,
        holdId: String? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "holdPause", unit: unit, gen: gen, set: set, holdId: holdId)
    }

    public static func holdResume(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        set: String,
        holdId: String? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "holdResume", unit: unit, gen: gen, set: set, holdId: holdId)
    }

    public static func holdReset(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        set: String,
        holdId: String? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "holdReset", unit: unit, gen: gen, set: set, holdId: holdId)
    }

    public static func holdStop(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        set: String,
        holdId: String? = nil,
        secs: Int
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "holdStop", unit: unit, gen: gen, set: set, holdId: holdId, secs: Double(secs))
    }

    public static func log(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        item: String,
        set: String,
        holdId: String? = nil,
        w: Double,
        r: Int,
        tgt: Int? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "log", unit: unit, gen: gen, item: item, set: set, holdId: holdId, w: w, r: r, tgt: tgt)
    }

    public static func rate(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        item: String,
        feel: String?
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "rate", unit: unit, gen: gen, item: item, feel: feel)
    }

    public static func skip(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        ref: String
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "skip", unit: unit, gen: gen, ref: ref)
    }

    public static func add(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        ref: String,
        secs: Double = 15
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "add", unit: unit, gen: gen, ref: ref, secs: secs)
    }

    public static func first(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        item: String,
        w: Double,
        localFirstSets: [WatchFirstSetTuple]? = nil
    ) -> WatchCommand {
        WatchCommand(
            id: id,
            src: src,
            n: n,
            wid: wid,
            at: at,
            kind: "first",
            unit: unit,
            gen: gen,
            item: item,
            w: w,
            localFirstSets: localFirstSets
        )
    }

    public static func base(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        k: String,
        w: Double
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "base", unit: unit, gen: gen, k: k, w: w)
    }

    public static func finish(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil,
        feel: String,
        kcal: Double? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "finish", unit: unit, gen: gen, feel: feel, kcal: kcal)
    }

    public static func pause(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "pause", unit: unit, gen: gen)
    }

    public static func resume(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "resume", unit: unit, gen: gen)
    }

    public static func cancel(
        id: String = UUID().uuidString,
        src: String,
        n: Int,
        wid: String,
        at: Double,
        unit: String,
        gen: Int64? = nil
    ) -> WatchCommand {
        WatchCommand(id: id, src: src, n: n, wid: wid, at: at, kind: "cancel", unit: unit, gen: gen)
    }
}

public struct WatchEnded: Codable, Sendable, Equatable {
    public var wid: String
    /// "saved" | "cancelled"
    public var how: String

    public init(wid: String, how: String) {
        self.wid = wid
        self.how = how
    }
}

/// Ordered iPhone -> watch transport envelope used identically for application context and sendMessage.
public struct WatchEnvelope: Sendable, Equatable {
    public var seq: Int64
    public var gen: Int64
    public var stateData: Data?
    public var ended: WatchEnded?

    public init(seq: Int64, gen: Int64, stateData: Data? = nil, ended: WatchEnded? = nil) {
        self.seq = seq
        self.gen = gen
        self.stateData = stateData
        self.ended = ended
    }

    public func toDictionary() -> [String: Any] {
        var dict: [String: Any] = [
            "seq": NSNumber(value: seq),
            "gen": NSNumber(value: gen)
        ]
        if let stateData {
            dict["state"] = stateData
        }
        if let ended {
            dict["ended"] = ["wid": ended.wid, "how": ended.how]
        }
        return dict
    }

    public static func fromDictionary(_ dict: [String: Any]) -> WatchEnvelope? {
        guard let seq = int64Value(dict["seq"]),
              let gen = int64Value(dict["gen"]) else {
            return nil
        }
        let stateData = dict["state"] as? Data
        var ended: WatchEnded? = nil
        if let e = dict["ended"] as? [String: Any],
           let wid = e["wid"] as? String,
           let how = e["how"] as? String {
            ended = WatchEnded(wid: wid, how: how)
        }
        return WatchEnvelope(seq: seq, gen: gen, stateData: stateData, ended: ended)
    }

    private static func int64Value(_ raw: Any?) -> Int64? {
        if let v = raw as? Int64 { return v }
        if let v = raw as? Int { return Int64(v) }
        if let v = raw as? NSNumber { return v.int64Value }
        if let v = raw as? Double, v.isFinite { return Int64(v) }
        return nil
    }

    private static func intValue(_ raw: Any?) -> Int? {
        if let v = raw as? Int { return v }
        if let v = raw as? Int64 { return Int(v) }
        if let v = raw as? NSNumber { return v.intValue }
        if let v = raw as? Double, v.isFinite { return Int(v) }
        return nil
    }
}

/// Persistent watch metadata stored alongside state/outbox/overlay in one atomic file.
public struct WatchMeta: Codable, Sendable, Equatable {
    public var src: String
    public var lastN: Int
    public var lastSeq: Int64
    public var gen: Int64
    public var confirmedWid: String?
    public var endedWid: String?
    public var endedHow: String?
    public var unsupportedVersion: Bool

    public init(
        src: String,
        lastN: Int = 0,
        lastSeq: Int64 = 0,
        gen: Int64 = 0,
        confirmedWid: String? = nil,
        endedWid: String? = nil,
        endedHow: String? = nil,
        unsupportedVersion: Bool = false
    ) {
        self.src = src
        self.lastN = lastN
        self.lastSeq = lastSeq
        self.gen = gen
        self.confirmedWid = confirmedWid
        self.endedWid = endedWid
        self.endedHow = endedHow
        self.unsupportedVersion = unsupportedVersion
    }

    private enum CodingKeys: String, CodingKey {
        case src, lastN, lastSeq, gen, confirmedWid, endedWid, endedHow, unsupportedVersion
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.src = (try? c.decode(String.self, forKey: .src)) ?? UUID().uuidString.lowercased()
        self.lastN = WatchDone.decodeInt(c, forKey: .lastN) ?? 0
        self.lastSeq = (try? c.decode(Int64.self, forKey: .lastSeq)) ?? 0
        self.gen = WatchDone.decodeInt64(c, forKey: .gen) ?? 0
        self.confirmedWid = try? c.decodeIfPresent(String.self, forKey: .confirmedWid)
        self.endedWid = try? c.decodeIfPresent(String.self, forKey: .endedWid)
        self.endedHow = try? c.decodeIfPresent(String.self, forKey: .endedHow)
        self.unsupportedVersion = (try? c.decode(Bool.self, forKey: .unsupportedVersion)) ?? false
    }

    public static func fresh() -> WatchMeta {
        WatchMeta(src: UUID().uuidString.lowercased())
    }
}

/// Single-file atomic watch storage payload: metadata, current state, outbox, overlay, and hold timer.
public struct WatchDiskStore: Codable, Sendable, Equatable {
    public var meta: WatchMeta
    public var state: WatchState?
    public var outbox: [WatchCommand]
    public var overlay: [WatchCommand]
    public var hold: WatchHoldTimer?

    public init(
        meta: WatchMeta = .fresh(),
        state: WatchState? = nil,
        outbox: [WatchCommand] = [],
        overlay: [WatchCommand] = [],
        hold: WatchHoldTimer? = nil
    ) {
        self.meta = meta
        self.state = state
        self.outbox = outbox
        self.overlay = overlay
        self.hold = hold
    }
}

/// Training day summary returned live by the open iPhone app (`days` message).
public struct WatchDay: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var name: String
    public var n: Int
    public var sug: Bool

    public init(id: String, name: String, n: Int, sug: Bool = false) {
        self.id = id
        self.name = name
        self.n = n
        self.sug = sug
    }
}

/// Parsed live response to a `days` or `startDay` message.
public enum WatchStartResponse: Sendable, Equatable {
    case days(items: [WatchDay], str: [String: String])
    case started
    case refused(why: String)
    case closed
    case failed
}
