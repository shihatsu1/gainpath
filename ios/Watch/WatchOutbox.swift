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
        let loadError: Bool
        let loaded: Bool

        init(
            meta: WatchMeta,
            state: WatchState?,
            outbox: [WatchCommand],
            overlay: [WatchCommand],
            hold: WatchHoldTimer?,
            loadError: Bool = false,
            loaded: Bool = true
        ) {
            self.meta = meta
            self.state = state
            self.outbox = outbox
            self.overlay = overlay
            self.hold = hold
            self.loadError = loadError
            self.loaded = loaded
        }
    }

    enum RemoveResult: Sendable, Equatable {
        case removed(remainingCount: Int)
        case writeFailed(remainingCount: Int)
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
    private let now: @Sendable () -> Date

    private var store: WatchDiskStore = WatchDiskStore()
    private var loaded = false
    private var lastLoadError = false

    init(baseDirectory: URL? = nil, now: @escaping @Sendable () -> Date = { Date() }) {
        let dir = baseDirectory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("GainPathWatch", isDirectory: true)
        self.baseDirectory = dir
        self.storeURL = dir.appendingPathComponent("watch-store.json", isDirectory: false)
        self.now = now
    }

    nonisolated var directoryURL: URL {
        baseDirectory
    }

    func load() -> Snapshot {
        loadIfNeeded()
        return makeSnapshot(store)
    }

    /// Atomically allocates `(src, n)` and appends the command to both `outbox` and `overlay`
    /// in ONE file write. If the write fails, in-memory state (including `lastN`) is untouched.
    func enqueueCommand(make: @Sendable (_ src: String, _ n: Int, _ gen: Int64) -> WatchCommand) -> EnqueueResult {
        loadIfNeeded()
        guard loaded else {
            return .writeFailed
        }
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
            if cmd.kind == "finish" || cmd.kind == "cancel" || (cmd.kind == "log" && cmd.set == h.set) {
                next.hold = nil
            }
        }
        guard persist(next) else {
            return .writeFailed
        }
        store = next
        lastLoadError = false
        return .saved(command: cmd, snapshot: makeSnapshot(store))
    }

    /// Atomically updates `hold` and allocates `(src, n)` + appends the command to `outbox` and `overlay`
    /// in ONE file write. If the write fails, in-memory state (including `hold` and `lastN`) is untouched.
    func updateHoldAndEnqueueCommand(
        transform: @Sendable (WatchHoldTimer?) -> WatchHoldTimer?,
        make: @Sendable (_ src: String, _ n: Int, _ gen: Int64) -> WatchCommand
    ) -> EnqueueResult {
        loadIfNeeded()
        guard loaded else {
            return .writeFailed
        }
        var next = store
        next.hold = transform(next.hold)
        next.meta.lastN += 1
        let cmd = make(next.meta.src, next.meta.lastN, next.meta.gen)
        if !next.outbox.contains(where: { $0.id == cmd.id }) {
            next.outbox.append(cmd)
        }
        if !next.overlay.contains(where: { $0.id == cmd.id }) {
            next.overlay.append(cmd)
        }
        if let h = next.hold, h.wid == cmd.wid {
            if cmd.kind == "finish" || cmd.kind == "cancel" || (cmd.kind == "log" && cmd.set == h.set) {
                next.hold = nil
            }
        }
        guard persist(next) else {
            return .writeFailed
        }
        store = next
        lastLoadError = false
        return .saved(command: cmd, snapshot: makeSnapshot(store))
    }

    /// Saves or clears the active hold timer atomically in `watch-store.json`.
    func setHold(_ hold: WatchHoldTimer?) -> HoldResult {
        updateHold { _ in hold }
    }

    /// Atomically transforms the latest persisted hold timer in `watch-store.json`.
    func updateHold(_ transform: @Sendable (WatchHoldTimer?) -> WatchHoldTimer?) -> HoldResult {
        loadIfNeeded()
        guard loaded else {
            return .writeFailed(makeSnapshot(store))
        }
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
        lastLoadError = false
        return .saved(makeSnapshot(store))
    }

    /// Removes a pending cancel overlay for `wid` (for example if the iPhone still reports it running after 20 s).
    func clearCancelOverlay(wid: String) -> Snapshot {
        loadIfNeeded()
        guard loaded else { return makeSnapshot(store) }
        var next = store
        let before = next.overlay.count
        next.overlay.removeAll { $0.wid == wid && $0.kind == "cancel" }
        if next.overlay.count != before, persist(next) {
            store = next
        }
        return makeSnapshot(store)
    }

    func peekFirst() -> WatchCommand? {
        loadIfNeeded()
        guard loaded else { return nil }
        return store.outbox.first
    }

    /// Removes the front command only after the iPhone replied `{ok:true}`.
    /// Reports `.writeFailed` when the updated queue cannot be written so the sender backs off.
    func markDelivered(id: String) -> RemoveResult {
        loadIfNeeded()
        guard loaded else {
            return .writeFailed(remainingCount: store.outbox.count)
        }
        var next = store
        next.outbox.removeAll { $0.id == id }
        if next.outbox.count == store.outbox.count {
            return .removed(remainingCount: store.outbox.count)
        }
        guard persist(next) else {
            return .writeFailed(remainingCount: store.outbox.count)
        }
        store = next
        lastLoadError = false
        return .removed(remainingCount: store.outbox.count)
    }

    /// Applies an ordered envelope from the iPhone and persists atomically to `watch-store.json`.
    func applyEnvelope(_ envelope: WatchEnvelope) -> EnvelopeResult {
        loadIfNeeded()
        guard loaded else {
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
        let applied = WatchFlow.applyEnvelope(envelope, to: store)
        guard applied.accepted else {
            return EnvelopeResult(
                snapshot: makeSnapshot(store),
                accepted: false,
                didResetSession: false,
                didEndCurrent: false,
                didChangeWorkoutWid: false,
                unsupportedVersion: applied.unsupportedVersion,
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
        lastLoadError = false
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
        Snapshot(meta: s.meta, state: s.state, outbox: s.outbox, overlay: s.overlay, hold: s.hold, loadError: lastLoadError, loaded: loaded)
    }

    /// Only a confirmed missing-file error from the read itself starts fresh silently.
    /// Read errors keep `loaded == false` so the next call retries without writing over the file.
    /// Undecodable files are moved aside to `watch-store.corrupt-<time>.json` (never deleted);
    /// if the move fails, nothing is written, `loaded` stays false, and `lastLoadError` is raised.
    private func loadIfNeeded() {
        guard !loaded else { return }
        let data: Data
        do {
            data = try Data(contentsOf: storeURL)
        } catch let error as NSError {
            let isMissing = error.domain == NSCocoaErrorDomain
                && (error.code == NSFileReadNoSuchFileError || error.code == NSFileNoSuchFileError)
            if isMissing {
                let fresh = WatchDiskStore()
                store = fresh
                loaded = true
                lastLoadError = !persist(fresh)
            } else {
                // Retry on next call; never write over an unreadable file.
                lastLoadError = true
            }
            return
        }
        do {
            let decoded = try JSONDecoder().decode(WatchDiskStore.self, from: data)
            guard !decoded.meta.src.isEmpty else {
                guard quarantineCorruptFile() else {
                    lastLoadError = true
                    return
                }
                let fresh = WatchDiskStore()
                store = fresh
                loaded = true
                lastLoadError = true
                _ = persist(fresh)
                return
            }
            store = decoded
            loaded = true
            lastLoadError = false
        } catch {
            guard quarantineCorruptFile() else {
                lastLoadError = true
                return
            }
            let fresh = WatchDiskStore()
            store = fresh
            loaded = true
            lastLoadError = true
            _ = persist(fresh)
        }
    }

    private func quarantineCorruptFile() -> Bool {
        let fm = FileManager.default
        let stamp = Int64(now().timeIntervalSince1970 * 1000.0)
        var target = baseDirectory.appendingPathComponent("watch-store.corrupt-\(stamp).json", isDirectory: false)
        var idx = 1
        while fm.fileExists(atPath: target.path) {
            target = baseDirectory.appendingPathComponent("watch-store.corrupt-\(stamp)-\(idx).json", isDirectory: false)
            idx += 1
        }
        do {
            try fm.moveItem(at: storeURL, to: target)
            return true
        } catch {
            return false
        }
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
