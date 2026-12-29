import Foundation

/// Thread-safe wrapper over a UserDefaults boolean switch (missing = false)
/// for two-way Apple Health body measurements sync.
struct HealthBodyEnabledSwitch: Sendable {
    let suiteName: String?
    let key: String

    init(suiteName: String? = nil, key: String = "gp_health_body_enabled") {
        self.suiteName = suiteName
        self.key = key
    }

    private var defaults: UserDefaults {
        if let suiteName, let suite = UserDefaults(suiteName: suiteName) {
            return suite
        }
        return .standard
    }

    func isEnabled() -> Bool {
        defaults.bool(forKey: key)
    }

    func setEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: key)
    }
}

/// Pure-Foundation queue, anchor store, and per-day picker for two-way Apple Health
/// body measurements sync (no HealthKit/UIKit). Tested directly on macOS via swiftc.
actor HealthBodyCore {
    static let queueFileName = "health-body-queue.json"
    static let stateFileName = "health-body-state.json"
    static let syncPrefix = "gp-body-"
    static let allTypes = [
        "bodyMass",
        "bodyFatPercentage",
        "bodyMassIndex",
        "leanBodyMass",
        "waistCircumference",
        "height"
    ]

    static func fieldName(for type: String) -> String? {
        switch type {
        case "bodyMass": return "w"
        case "bodyFatPercentage": return "fat"
        case "bodyMassIndex": return "bmi"
        case "leanBodyMass": return "lean"
        case "waistCircumference": return "waist"
        case "height": return "ht"
        default: return nil
        }
    }

    static func typeName(for field: String) -> String? {
        switch field {
        case "w": return "bodyMass"
        case "fat": return "bodyFatPercentage"
        case "bmi": return "bodyMassIndex"
        case "lean": return "leanBodyMass"
        case "waist": return "waistCircumference"
        case "ht": return "height"
        default: return nil
        }
    }

    static func syncIdentifier(type: String, dk: String) -> String {
        "\(syncPrefix)\(type)-\(dk)"
    }

    static func isOwnSample(sourceBundleId: String?, syncId: String?, ownBundleId: String) -> Bool {
        if let sid = syncId, sid.hasPrefix(syncPrefix) {
            return true
        }
        if let bid = sourceBundleId, !ownBundleId.isEmpty, bid == ownBundleId {
            return true
        }
        return false
    }

    /// Converts Apple Health bodyFatPercentage (0...1) to GainPath percent (0...100), rounded to 1 decimal.
    static func fatFromHealth(_ fraction: Double) -> Double {
        let pct = fraction * 100.0
        return (pct * 10.0).rounded() / 10.0
    }

    /// Converts GainPath body fat percent (0...100) to Apple Health fraction (0...1).
    static func fatToHealth(_ percent: Double) -> Double {
        max(0.0, min(1.0, percent / 100.0))
    }

    static func round1(_ v: Double) -> Double {
        (v * 10.0).rounded() / 10.0
    }

    static func round3(_ v: Double) -> Double {
        (v * 1000.0).rounded() / 1000.0
    }

    static func localDk(from date: Date, timeZone: TimeZone = .current) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let comps = cal.dateComponents([.year, .month, .day], from: date)
        let y = comps.year ?? 1970
        let m = comps.month ?? 1
        let d = comps.day ?? 1
        return String(format: "%04d-%02d-%02d", y, m, d)
    }

    static func dayBounds(for dk: String, timeZone: TimeZone = .current) -> (start: Date, end: Date)? {
        let parts = dk.split(separator: "-")
        guard parts.count == 3,
              let y = Int(parts[0]),
              let m = Int(parts[1]),
              let d = Int(parts[2]) else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        var comps = DateComponents()
        comps.year = y
        comps.month = m
        comps.day = d
        comps.hour = 0
        comps.minute = 0
        comps.second = 0
        guard let start = cal.date(from: comps),
              let end = cal.date(byAdding: .day, value: 1, to: start) else { return nil }
        return (start, end)
    }

    static func isEmptyRead(anyFailed: Bool, anyAnchorBefore: Bool, totalAdded: Int, deletedCount: Int) -> Bool {
        !anyFailed && !anyAnchorBefore && totalAdded == 0 && deletedCount == 0
    }

    struct BodySample: Codable, Sendable, Equatable {
        let type: String
        let field: String
        let dk: String
        let value: Double
        let at: Double
        let uuid: String
        let sourceBundleId: String?
        let syncId: String?
    }

    struct PickResult: Sendable, Equatable {
        let foreign: [BodySample]
        let own: [BodySample]
    }

    /// Picks the newest sample per (type, local day key) for foreign and own samples separately.
    static func pickNewestPerDay(samples: [BodySample], ownBundleId: String) -> PickResult {
        var foreignBest: [String: BodySample] = [:]
        var ownBest: [String: BodySample] = [:]
        foreignBest.reserveCapacity(min(samples.count, 4096))

        for s in samples {
            guard s.value.isFinite, s.value > 0, s.at.isFinite else { continue }
            let key = "\(s.type)|\(s.dk)"
            if isOwnSample(sourceBundleId: s.sourceBundleId, syncId: s.syncId, ownBundleId: ownBundleId) {
                if let cur = ownBest[key] {
                    if s.at > cur.at || (s.at == cur.at && s.uuid > cur.uuid) {
                        ownBest[key] = s
                    }
                } else {
                    ownBest[key] = s
                }
            } else {
                if let cur = foreignBest[key] {
                    if s.at > cur.at || (s.at == cur.at && s.uuid > cur.uuid) {
                        foreignBest[key] = s
                    }
                } else {
                    foreignBest[key] = s
                }
            }
        }

        let foreign = foreignBest.values.sorted {
            if $0.dk != $1.dk { return $0.dk < $1.dk }
            return $0.type < $1.type
        }
        let own = ownBest.values.sorted {
            if $0.dk != $1.dk { return $0.dk < $1.dk }
            return $0.type < $1.type
        }
        return PickResult(foreign: foreign, own: own)
    }

    struct BodyOp: Codable, Sendable, Equatable {
        let kind: String // "upsert" or "delete"
        let type: String
        let field: String
        let dk: String
        let value: Double?
        let at: Double
        let ver: Double
        let syncId: String
        let isCalc: Bool?

        init(kind: String, type: String, field: String, dk: String, value: Double?, at: Double, ver: Double = 1, syncId: String, isCalc: Bool? = nil) {
            self.kind = kind
            self.type = type
            self.field = field
            self.dk = dk
            self.value = value
            self.at = at
            self.ver = ver
            self.syncId = syncId
            self.isCalc = isCalc
        }

        private enum CodingKeys: String, CodingKey {
            case kind, type, field, dk, value, at, ver, syncId, isCalc
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            kind = try c.decode(String.self, forKey: .kind)
            type = try c.decode(String.self, forKey: .type)
            field = try c.decode(String.self, forKey: .field)
            dk = try c.decode(String.self, forKey: .dk)
            value = try c.decodeIfPresent(Double.self, forKey: .value)
            at = try c.decode(Double.self, forKey: .at)
            ver = try c.decodeIfPresent(Double.self, forKey: .ver) ?? 1
            syncId = try c.decode(String.self, forKey: .syncId)
            isCalc = try c.decodeIfPresent(Bool.self, forKey: .isCalc)
        }
    }

    struct QueueState: Codable, Sendable, Equatable {
        var pending: [BodyOp]
        var lastError: String?

        static let empty = QueueState(pending: [], lastError: nil)
    }

    struct SyncState: Codable, Sendable, Equatable {
        var anchors: [String: String]
        /// Maps our own saved Health sample UUID -> "field:dk" so deletions in Health can be recognized.
        var ownUuids: [String: String]

        static let empty = SyncState(anchors: [:], ownUuids: [:])
    }

    struct Snapshot: Sendable, Equatable {
        let pendingCount: Int
        let lastError: String?
        let anchorCount: Int
    }

    struct EraseResult: Sendable, Equatable {
        let ok: Bool
        let error: String?
    }

    private let baseDirectory: URL
    private let queueURL: URL
    private let stateURL: URL
    private let now: @Sendable () -> Date
    private let enabledSwitch: HealthBodyEnabledSwitch
    private var queue: QueueState = .empty
    private var syncState: SyncState = .empty
    private var loaded = false

    init(
        baseDirectory: URL,
        now: @escaping @Sendable () -> Date = { Date() },
        enabledSwitch: HealthBodyEnabledSwitch = HealthBodyEnabledSwitch()
    ) {
        self.baseDirectory = baseDirectory
        self.queueURL = baseDirectory.appendingPathComponent(Self.queueFileName, isDirectory: false)
        self.stateURL = baseDirectory.appendingPathComponent(Self.stateFileName, isDirectory: false)
        self.now = now
        self.enabledSwitch = enabledSwitch
    }

    func isEnabled() -> Bool {
        enabledSwitch.isEnabled()
    }

    func setEnabled(_ enabled: Bool) {
        enabledSwitch.setEnabled(enabled)
    }

    func snapshot() -> Snapshot {
        loadIfNeeded()
        return Snapshot(
            pendingCount: queue.pending.count,
            lastError: queue.lastError,
            anchorCount: syncState.anchors.count
        )
    }

    func anchors() -> [String: String] {
        loadIfNeeded()
        return syncState.anchors
    }

    func ownUuidKey(_ uuid: String) -> String? {
        loadIfNeeded()
        return syncState.ownUuids[uuid]
    }

    func recordOwnUuid(_ uuid: String, field: String, dk: String) -> Bool {
        loadIfNeeded()
        let prev = syncState
        let key = "\(field):\(dk)"
        syncState.ownUuids = syncState.ownUuids.filter { $0.value != key }
        syncState.ownUuids[uuid] = key
        guard persist(syncState, to: stateURL) else {
            syncState = prev
            return false
        }
        return true
    }

    func removeOwnUuid(_ uuid: String) {
        loadIfNeeded()
        guard syncState.ownUuids[uuid] != nil else { return }
        let prev = syncState
        syncState.ownUuids.removeValue(forKey: uuid)
        if !persist(syncState, to: stateURL) {
            syncState = prev
        }
    }

    func ackAnchors(_ nextAnchors: [String: String], removeOwnUuids: [String] = []) -> Bool {
        loadIfNeeded()
        let prev = syncState
        for (k, v) in nextAnchors where Self.allTypes.contains(k) {
            syncState.anchors[k] = v
        }
        for uuid in removeOwnUuids {
            syncState.ownUuids.removeValue(forKey: uuid)
        }
        guard persist(syncState, to: stateURL) else {
            syncState = prev
            return false
        }
        return true
    }

    func enqueueUpsert(type: String, field: String, dk: String, value: Double, at: Double, ver: Double = 1, syncId: String, isCalc: Bool? = nil) -> Bool {
        loadIfNeeded()
        guard enabledSwitch.isEnabled(),
              Self.allTypes.contains(type),
              value.isFinite, value > 0, at.isFinite, ver.isFinite else {
            return false
        }
        let prev = queue
        queue.pending.removeAll { $0.syncId == syncId }
        queue.pending.append(BodyOp(kind: "upsert", type: type, field: field, dk: dk, value: value, at: at, ver: ver, syncId: syncId, isCalc: isCalc))
        guard persist(queue, to: queueURL) else {
            queue = prev
            return false
        }
        return true
    }

    func enqueueDelete(type: String, field: String, dk: String, syncId: String) -> Bool {
        loadIfNeeded()
        guard enabledSwitch.isEnabled(), Self.allTypes.contains(type) else {
            return false
        }
        let prev = queue
        let nowMs = now().timeIntervalSince1970 * 1000.0
        queue.pending.removeAll { $0.syncId == syncId }
        queue.pending.append(BodyOp(kind: "delete", type: type, field: field, dk: dk, value: nil, at: nowMs, ver: nowMs, syncId: syncId, isCalc: nil))
        guard persist(queue, to: queueURL) else {
            queue = prev
            return false
        }
        return true
    }

    func nextPendingIfEnabled() -> BodyOp? {
        guard enabledSwitch.isEnabled() else { return nil }
        loadIfNeeded()
        return queue.pending.first
    }

    func pendingOpsIfEnabled() -> [BodyOp] {
        guard enabledSwitch.isEnabled() else { return [] }
        loadIfNeeded()
        return queue.pending
    }

    func markDone(syncId: String, at: Double, ver: Double = 1) -> Bool {
        loadIfNeeded()
        let prev = queue
        queue.pending.removeAll { $0.syncId == syncId && $0.at == at && $0.ver == ver }
        if queue.lastError == "locked" || queue.lastError == "denied" || queue.lastError == "saveFailed" {
            queue.lastError = nil
        }
        guard persist(queue, to: queueURL) else {
            queue = prev
            return false
        }
        return true
    }

    func setLastError(_ error: String?) -> Bool {
        loadIfNeeded()
        if queue.lastError == error { return true }
        let prev = queue
        queue.lastError = error
        guard persist(queue, to: queueURL) else {
            queue = prev
            return false
        }
        return true
    }

    func disable() -> Bool {
        enabledSwitch.setEnabled(false)
        loadIfNeeded()
        queue.pending.removeAll()
        queue.lastError = nil
        if persist(queue, to: queueURL) { return true }
        try? FileManager.default.removeItem(at: queueURL)
        return !FileManager.default.fileExists(atPath: queueURL.path)
    }

    func eraseAll() -> EraseResult {
        enabledSwitch.setEnabled(false)
        loaded = true
        let fm = FileManager.default
        let names = (try? fm.contentsOfDirectory(atPath: baseDirectory.path)) ?? []
        for name in names where name.hasPrefix("health-body") {
            do {
                try fm.removeItem(at: baseDirectory.appendingPathComponent(name, isDirectory: false))
            } catch {
                return EraseResult(ok: false, error: error.localizedDescription)
            }
        }
        queue = .empty
        syncState = .empty
        return EraseResult(ok: true, error: nil)
    }

    func reloadFromDisk() {
        loaded = false
        loadIfNeeded()
    }

    // MARK: - Persistence

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        queue = loadJSON(from: queueURL, prefix: "health-body-queue", fallback: .empty)
        syncState = loadJSON(from: stateURL, prefix: "health-body-state", fallback: .empty)
    }

    private func loadJSON<T: Decodable>(from url: URL, prefix: String, fallback: T) -> T {
        let fm = FileManager.default
        guard fm.fileExists(atPath: url.path) else { return fallback }
        do {
            let data = try Data(contentsOf: url)
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            quarantineCorruptFile(url: url, prefix: prefix)
            return fallback
        }
    }

    private func quarantineCorruptFile(url: URL, prefix: String) {
        let fm = FileManager.default
        let stamp = Int64(now().timeIntervalSince1970 * 1000.0)
        var target = baseDirectory.appendingPathComponent("\(prefix).corrupt-\(stamp).json", isDirectory: false)
        var idx = 1
        while fm.fileExists(atPath: target.path) {
            target = baseDirectory.appendingPathComponent("\(prefix).corrupt-\(stamp)-\(idx).json", isDirectory: false)
            idx += 1
        }
        try? fm.moveItem(at: url, to: target)
    }

    private func persist<T: Encodable>(_ value: T, to url: URL) -> Bool {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(value)
            try data.write(to: url, options: [.atomic])
            #if os(iOS)
            try? fm.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: url.path
            )
            #endif
            return true
        } catch {
            return false
        }
    }
}
