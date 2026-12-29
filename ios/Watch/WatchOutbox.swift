import Foundation

/// Persists ALL watch-side protocol state in ONE atomic file (`watch-store.json`):
/// - `meta`: `src`, monotonic `lastN`, last accepted `lastSeq`, reset generation `gen`, ended/confirmed markers
/// - `state`: last accepted `WatchState` from iPhone
/// - `outbox`: commands waiting for iPhone `{ok:true}` (sent strictly one at a time in order)
/// - `overlay`: commands with `n > state.done.n` for this `src` (kept per-wid until that wid ends)
actor WatchOutbox {
    struct Snapshot: Sendable {
        let meta: WatchMeta
        let state: WatchState?
        let outbox: [WatchCommand]
        let overlay: [WatchCommand]
        let hold: WatchHoldTimer?
    }

    enum EnqueueResult: Sendable {
        case saved(command: WatchCommand, snapshot: Snapshot)
        case writeFailed
    }

    enum HoldResult: Sendable {
        case saved(Snapshot)
        case writeFailed(Snapshot)
    }

    struct EnvelopeResult: Sendable {
        let snapshot: Snapshot
        let accepted: Bool
        let didResetSession: Bool
        let didEndCurrent: Bool
        let didChangeWorkoutWid: Bool
        let unsupportedVersion: Bool
        let writeFailed: Bool
    }

    private let baseDirectory: URL
    private let storeURL: URL

    private var store: WatchDiskStore = WatchDiskStore()
    private var loaded = false

    init(baseDirectory: URL? = nil) {
        let dir = baseDirectory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("GainPathWatch", isDirectory: true)
        self.baseDirectory = dir
        self.storeURL = dir.appendingPathComponent("watch-store.json", isDirectory: false)
    }

    func load() -> Snapshot {
        loadIfNeeded()
        return makeSnapshot(store)
    }

    /// Atomically allocates `(src, n)` and appends the command to both `outbox` and `overlay`
    /// in ONE file write. If the write fails, in-memory state (including `lastN`) is untouched.
    func enqueueCommand(make: @Sendable (_ src: String, _ n: Int, _ gen: Int64) -> WatchCommand) -> EnqueueResult {
        loadIfNeeded()
        var next = store
        next.meta.lastN += 1
        let cmd = make(next.meta.src, next.meta.lastN, next.meta.gen)
        if !next.outbox.contains(where: { $0.id == cmd.id }) {
            next.outbox.append(cmd)
        }
        if !next.overlay.contains(where: { $0.id == cmd.id }) {
            next.overlay.append(cmd)
        }
        if let h = next.hold, h.wid == cmd.wid {
            if cmd.kind == "finish" || (cmd.kind == "log" && cmd.set == h.set) {
                next.hold = nil
            }
        }
        guard persist(next) else {
            return .writeFailed
        }
        store = next
        return .saved(command: cmd, snapshot: makeSnapshot(store))
    }

    /// Saves or clears the active hold timer atomically in `watch-store.json`.
    func setHold(_ hold: WatchHoldTimer?) -> HoldResult {
        updateHold { _ in hold }
    }

    /// Atomically transforms the latest persisted hold timer in `watch-store.json`.
    func updateHold(_ transform: @Sendable (WatchHoldTimer?) -> WatchHoldTimer?) -> HoldResult {
        loadIfNeeded()
        let nextHold = transform(store.hold)
        if nextHold == store.hold {
            return .saved(makeSnapshot(store))
        }
        var next = store
        next.hold = nextHold
        guard persist(next) else {
            return .writeFailed(makeSnapshot(store))
        }
        store = next
        return .saved(makeSnapshot(store))
    }

    func peekFirst() -> WatchCommand? {
        loadIfNeeded()
        return store.outbox.first
    }

    /// Removes the front command only after the iPhone replied `{ok:true}`.
    func markDelivered(id: String) -> [WatchCommand] {
        loadIfNeeded()
        var next = store
        next.outbox.removeAll { $0.id == id }
        if next.outbox.count == store.outbox.count {
            return store.outbox
        }
        if persist(next) {
            store = next
        }
        return store.outbox
    }

    /// Applies an ordered envelope from the iPhone and persists atomically to `watch-store.json`.
    func applyEnvelope(_ envelope: WatchEnvelope) -> EnvelopeResult {
        loadIfNeeded()
        let applied = WatchFlow.applyEnvelope(envelope, to: store)
        guard applied.accepted else {
            return EnvelopeResult(
                snapshot: makeSnapshot(store),
                accepted: false,
                didResetSession: false,
                didEndCurrent: false,
                didChangeWorkoutWid: false,
                unsupportedVersion: false,
                writeFailed: false
            )
        }
        guard persist(applied.store) else {
            return EnvelopeResult(
                snapshot: makeSnapshot(store),
                accepted: false,
                didResetSession: false,
                didEndCurrent: false,
                didChangeWorkoutWid: false,
                unsupportedVersion: false,
                writeFailed: true
            )
        }
        store = applied.store
        return EnvelopeResult(
            snapshot: makeSnapshot(store),
            accepted: true,
            didResetSession: applied.didResetSession,
            didEndCurrent: applied.didEndCurrent,
            didChangeWorkoutWid: applied.didChangeWorkoutWid,
            unsupportedVersion: applied.unsupportedVersion,
            writeFailed: false
        )
    }

    // MARK: - Persistence

    private func makeSnapshot(_ s: WatchDiskStore) -> Snapshot {
        Snapshot(meta: s.meta, state: s.state, outbox: s.outbox, overlay: s.overlay, hold: s.hold)
    }

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        if let decoded: WatchDiskStore = loadJSON(WatchDiskStore.self, from: storeURL), !decoded.meta.src.isEmpty {
            store = decoded
            return
        }
        let fresh = WatchDiskStore()
        store = fresh
        _ = persist(fresh)
    }

    private func loadJSON<T: Decodable>(_ type: T.Type, from url: URL) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private func persist(_ value: WatchDiskStore) -> Bool {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(value)
            try data.write(to: storeURL, options: [.atomic])
            #if os(watchOS) || os(iOS)
            try? fm.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: storeURL.path
            )
            #endif
            return true
        } catch {
            return false
        }
    }
}
