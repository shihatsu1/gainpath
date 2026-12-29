import Foundation

/// Pure-Foundation queue for Apple Health workout saves (no HealthKit/UIKit).
/// Persists pending entries and the last 500 saved cids atomically to
/// `Application Support/GainPath/health-queue.json`.
actor HealthQueueCore {
    struct Entry: Codable, Sendable, Equatable {
        let cid: Double
        let start: Double
        let end: Double
        /// Kept decodable for older queue files; never written as a HealthKit energy sample.
        let kcal: Double?

        init(cid: Double, start: Double, end: Double, kcal: Double? = nil) {
            self.cid = cid
            self.start = start
            self.end = end
            self.kcal = kcal
        }
    }

    struct State: Codable, Sendable, Equatable {
        var pending: [Entry]
        var savedCids: [Double]
        var lastError: String?

        static let empty = State(pending: [], savedCids: [], lastError: nil)
    }

    enum EnqueueResult: Sendable, Equatable {
        case queued
        case duplicate
        case rejected(String)
        case writeFailed
    }

    struct Snapshot: Sendable, Equatable {
        let pendingCount: Int
        let lastError: String?
    }

    struct EraseResult: Sendable, Equatable {
        let ok: Bool
        let error: String?
    }

    static let fileName = "health-queue.json"
    static let maxFutureSkewMs: Double = 5 * 60 * 1000
    static let maxDurationMs: Double = 12 * 60 * 60 * 1000
    static let maxSavedCids = 500

    private let baseDirectory: URL
    private let fileURL: URL
    private let now: @Sendable () -> Date
    private var state: State
    private var loaded = false

    init(
        baseDirectory: URL,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.baseDirectory = baseDirectory
        self.fileURL = baseDirectory.appendingPathComponent(Self.fileName, isDirectory: false)
        self.now = now
        self.state = .empty
    }

    static func sanitizeKcal(_ kcal: Double?) -> Double? {
        guard let kcal, kcal.isFinite, kcal > 0, kcal <= 5000 else {
            return nil
        }
        return kcal
    }

    static func validate(cid: Double, start: Double, end: Double, nowMs: Double) -> String? {
        guard cid.isFinite, start.isFinite, end.isFinite else {
            return "invalid"
        }
        guard end > start else {
            return "invalid"
        }
        guard end <= nowMs + maxFutureSkewMs else {
            return "future"
        }
        guard end - start <= maxDurationMs else {
            return "tooLong"
        }
        return nil
    }

    func snapshot() -> Snapshot {
        loadIfNeeded()
        return Snapshot(pendingCount: state.pending.count, lastError: state.lastError)
    }

    func nextPending() -> Entry? {
        loadIfNeeded()
        return state.pending.first
    }

    func savedCids() -> [Double] {
        loadIfNeeded()
        return state.savedCids
    }

    func enqueue(cid: Double, start: Double, end: Double, kcal: Double? = nil, nowMs: Double? = nil) -> EnqueueResult {
        loadIfNeeded()
        let refMs = nowMs ?? (now().timeIntervalSince1970 * 1000.0)
        if let reason = Self.validate(cid: cid, start: start, end: end, nowMs: refMs) {
            if reason == "tooLong" {
                let prev = state
                state.lastError = "tooLong"
                if !persist(state) {
                    state = prev
                }
            }
            return .rejected(reason)
        }
        if state.savedCids.contains(cid) || state.pending.contains(where: { $0.cid == cid }) {
            return .duplicate
        }
        let prev = state
        state.pending.append(Entry(cid: cid, start: start, end: end, kcal: Self.sanitizeKcal(kcal)))
        if state.lastError == "tooLong" {
            state.lastError = nil
        }
        guard persist(state) else {
            state = prev
            return .writeFailed
        }
        return .queued
    }

    func markSaved(cid: Double) -> Bool {
        loadIfNeeded()
        let prev = state
        state.pending.removeAll { $0.cid == cid }
        if !state.savedCids.contains(cid) {
            state.savedCids.append(cid)
            if state.savedCids.count > Self.maxSavedCids {
                state.savedCids.removeFirst(state.savedCids.count - Self.maxSavedCids)
            }
        }
        if state.lastError == "locked" || state.lastError == "denied" || state.lastError == "saveFailed" {
            state.lastError = nil
        }
        guard persist(state) else {
            state = prev
            return false
        }
        return true
    }

    func setLastError(_ error: String?) -> Bool {
        loadIfNeeded()
        if state.lastError == error { return true }
        let prev = state
        state.lastError = error
        guard persist(state) else {
            state = prev
            return false
        }
        return true
    }

    /// Drops pending entries when the user turns Health saving off.
    /// Already saved cids are kept so workouts already in Health are never resent.
    func disable() -> Bool {
        loadIfNeeded()
        state.pending.removeAll()
        state.lastError = nil
        if persist(state) { return true }
        // Off must mean off, even when the file can't be rewritten (full disk): delete it instead.
        // That forgets the saved cids, but Health's sync identifier still prevents duplicates.
        try? FileManager.default.removeItem(at: fileURL)
        return !FileManager.default.fileExists(atPath: fileURL.path)
    }

    /// Clears pending entries and saved cids and removes the queue file on Reset.
    func eraseAll() -> EraseResult {
        loaded = true
        let fm = FileManager.default
        // Set-aside corrupt files hold workout times too.
        let names = (try? fm.contentsOfDirectory(atPath: baseDirectory.path)) ?? []
        for name in names where name.hasPrefix("health-queue") {
            do {
                try fm.removeItem(at: baseDirectory.appendingPathComponent(name, isDirectory: false))
            } catch {
                return EraseResult(ok: false, error: error.localizedDescription)
            }
        }
        state = .empty
        return EraseResult(ok: true, error: nil)
    }

    /// Forces a reload from disk (useful for testing corruption recovery).
    func reloadFromDisk() {
        loaded = false
        loadIfNeeded()
    }

    // MARK: - Persistence

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        let fm = FileManager.default
        guard fm.fileExists(atPath: fileURL.path) else {
            state = .empty
            return
        }
        do {
            let data = try Data(contentsOf: fileURL)
            let decoded = try JSONDecoder().decode(State.self, from: data)
            state = decoded
        } catch {
            quarantineCorruptFile()
            state = .empty
        }
    }

    private func quarantineCorruptFile() {
        let fm = FileManager.default
        let stamp = Int64(now().timeIntervalSince1970 * 1000.0)
        let dest = baseDirectory.appendingPathComponent("health-queue.corrupt-\(stamp).json", isDirectory: false)
        var target = dest
        var idx = 1
        while fm.fileExists(atPath: target.path) {
            target = baseDirectory.appendingPathComponent("health-queue.corrupt-\(stamp)-\(idx).json", isDirectory: false)
            idx += 1
        }
        try? fm.moveItem(at: fileURL, to: target)
    }

    private func persist(_ newState: State) -> Bool {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(newState)
            try data.write(to: fileURL, options: [.atomic])
            #if os(iOS)
            try? fm.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: fileURL.path
            )
            #endif
            return true
        } catch {
            return false
        }
    }
}
