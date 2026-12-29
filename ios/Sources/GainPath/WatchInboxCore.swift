import Foundation

/// Pure-Foundation inbox for commands sent from Apple Watch (no WatchConnectivity/UIKit).
/// Persists up to 500 unapplied commands atomically to
/// `Application Support/GainPath/watch-inbox.json`.
/// Envelope sequence (`seq`) and reset generation (`gen`) live in `watch-meta.json`,
/// which survives `eraseAll()` so older commands and envelopes are always rejected.
actor WatchInboxCore {
    struct Entry: Codable, Sendable, Equatable {
        let id: String
        let json: String
    }

    struct Meta: Codable, Sendable, Equatable {
        var seq: Int64
        var gen: Int64

        static let empty = Meta(seq: 0, gen: 0)
    }

    enum AppendResult: Sendable, Equatable {
        case appended
        case duplicate
        case dropped
        case full
        case writeFailed
    }

    struct EraseResult: Sendable, Equatable {
        let ok: Bool
        let error: String?
    }

    static let fileName = "watch-inbox.json"
    static let metaFileName = "watch-meta.json"
    static let maxEntries = 500

    private let baseDirectory: URL
    private let fileURL: URL
    private let metaURL: URL
    private let now: @Sendable () -> Date
    private var entries: [Entry] = []
    private var meta: Meta = .empty
    private var loaded = false
    private var metaLoaded = false
    private var metaDirty = false

    init(
        baseDirectory: URL,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.baseDirectory = baseDirectory
        self.fileURL = baseDirectory.appendingPathComponent(Self.fileName, isDirectory: false)
        self.metaURL = baseDirectory.appendingPathComponent(Self.metaFileName, isDirectory: false)
        self.now = now
    }

    /// Issues the next envelope sequence number and returns `(seq, gen)` saved together.
    func nextSeqAndGen() -> (seq: Int64, gen: Int64) {
        loadMetaIfNeeded()
        let nowMs = Int64(now().timeIntervalSince1970 * 1000.0)
        meta.seq = max(meta.seq + 1, nowMs)
        metaDirty = !persistMeta(meta)
        return (meta.seq, meta.gen)
    }

    /// Issues the next envelope sequence number: `max(last + 1, current epoch ms)`, saved on disk.
    func nextSeq() -> Int64 {
        return nextSeqAndGen().seq
    }

    func currentGen() -> Int64 {
        loadMetaIfNeeded()
        retryPersistMetaIfDirty()
        return meta.gen
    }

    /// Advances reset generation with clock-based `max(gen + 1, now)` and issues a fresh sequence number.
    /// Both are saved together; on write failure, values stay in memory and `metaDirty` keeps retrying.
    func advanceGenForReset() -> (seq: Int64, gen: Int64, ok: Bool) {
        loadMetaIfNeeded()
        let nowMs = Int64(now().timeIntervalSince1970 * 1000.0)
        meta.gen = max(meta.gen + 1, nowMs)
        meta.seq = max(meta.seq + 1, nowMs)
        let ok = persistMeta(meta)
        metaDirty = !ok
        return (meta.seq, meta.gen, ok)
    }

    /// Appends a command JSON string if its `id` is not already stored.
    /// Returns `.dropped` without storing anything when `gen` is older than the current generation.
    /// Returns `.appended` or `.duplicate` only after disk state is intact.
    func append(id: String, json: String, gen: Int64? = nil) -> AppendResult {
        loadIfNeeded()
        loadMetaIfNeeded()
        retryPersistMetaIfDirty()
        if let gen, gen < meta.gen {
            return .dropped
        }
        guard !id.isEmpty, !json.isEmpty else {
            return .writeFailed
        }
        if entries.contains(where: { $0.id == id }) {
            return .duplicate
        }
        guard entries.count < Self.maxEntries else {
            return .full
        }
        let prev = entries
        entries.append(Entry(id: id, json: json))
        guard persist(entries) else {
            entries = prev
            return .writeFailed
        }
        return .appended
    }

    /// Returns stored commands in arrival order.
    func list() -> [Entry] {
        loadIfNeeded()
        return entries
    }

    /// Removes commands whose `id` is in `ids`.
    func remove(ids: [String]) -> Bool {
        loadIfNeeded()
        guard !ids.isEmpty else { return true }
        let idSet = Set(ids)
        let filtered = entries.filter { !idSet.contains($0.id) }
        if filtered.count == entries.count {
            return true
        }
        let prev = entries
        entries = filtered
        guard persist(entries) else {
            entries = prev
            return false
        }
        return true
    }

    /// Removes the inbox file and any set-aside corrupt inbox files on Reset.
    func eraseAll() -> EraseResult {
        loaded = true
        let fm = FileManager.default
        let names = (try? fm.contentsOfDirectory(atPath: baseDirectory.path)) ?? []
        for name in names where name.hasPrefix("watch-inbox") {
            do {
                try fm.removeItem(at: baseDirectory.appendingPathComponent(name, isDirectory: false))
            } catch {
                return EraseResult(ok: false, error: error.localizedDescription)
            }
        }
        entries = []
        return EraseResult(ok: true, error: nil)
    }

    /// Forces a reload from disk (useful for tests).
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
            entries = []
            return
        }
        do {
            let data = try Data(contentsOf: fileURL)
            entries = try JSONDecoder().decode([Entry].self, from: data)
        } catch {
            quarantineCorruptFile()
            entries = []
        }
    }

    private func loadMetaIfNeeded() {
        guard !metaLoaded else { return }
        metaLoaded = true
        let fm = FileManager.default
        if fm.fileExists(atPath: metaURL.path),
           let data = try? Data(contentsOf: metaURL),
           let decoded = try? JSONDecoder().decode(Meta.self, from: data) {
            meta = decoded
            metaDirty = false
            return
        }
        let nowMs = Int64(now().timeIntervalSince1970 * 1000.0)
        meta = Meta(seq: nowMs, gen: nowMs)
        metaDirty = !persistMeta(meta)
    }

    private func retryPersistMetaIfDirty() {
        if metaDirty && persistMeta(meta) {
            metaDirty = false
        }
    }

    private func persistMeta(_ newMeta: Meta) -> Bool {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(newMeta)
            try data.write(to: metaURL, options: [.atomic])
            #if os(iOS)
            try? fm.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: metaURL.path
            )
            #endif
            return true
        } catch {
            return false
        }
    }

    private func quarantineCorruptFile() {
        let fm = FileManager.default
        let stamp = Int64(now().timeIntervalSince1970 * 1000.0)
        let dest = baseDirectory.appendingPathComponent("watch-inbox.corrupt-\(stamp).json", isDirectory: false)
        var target = dest
        var idx = 1
        while fm.fileExists(atPath: target.path) {
            target = baseDirectory.appendingPathComponent("watch-inbox.corrupt-\(stamp)-\(idx).json", isDirectory: false)
            idx += 1
        }
        try? fm.moveItem(at: fileURL, to: target)
    }

    private func persist(_ newEntries: [Entry]) -> Bool {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(newEntries)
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
