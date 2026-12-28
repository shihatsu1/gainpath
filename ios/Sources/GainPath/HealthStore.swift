import Foundation
import HealthKit

/// Write-only Apple Health workout saver backed by `HealthQueueCore`.
/// Never requests read access and never writes energy, distance or heart-rate samples.
actor HealthStore {
    struct StatusPayload: Sendable {
        let status: String
        let pending: Int
        let lastError: String?
    }

    struct EnqueuePayload: Sendable {
        let ok: Bool
        let reason: String?
    }

    private let core: HealthQueueCore
    private let hkStore: HKHealthStore?
    private var isFlushing = false
    private var flushAgain = false
    /// Bumped by disable and Reset: a save already under way stops before anything reaches Health.
    private var stopCount = 0
    private struct Stopped: Error {}

    init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = appSupport.appendingPathComponent("GainPath", isDirectory: true)
        self.core = HealthQueueCore(baseDirectory: dir)
        self.hkStore = HKHealthStore.isHealthDataAvailable() ? HKHealthStore() : nil
    }

    func authorizationStatus() -> String {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else {
            return "unavailable"
        }
        switch store.authorizationStatus(for: HKObjectType.workoutType()) {
        case .notDetermined:
            return "notDetermined"
        case .sharingDenied:
            return "denied"
        case .sharingAuthorized:
            return "authorized"
        @unknown default:
            return "unavailable"
        }
    }

    func status() async -> StatusPayload {
        let snap = await core.snapshot()
        return StatusPayload(
            status: authorizationStatus(),
            pending: snap.pendingCount,
            lastError: snap.lastError
        )
    }

    func requestAuthorization() async -> StatusPayload {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else {
            return await status()
        }
        do {
            try await store.requestAuthorization(toShare: [HKObjectType.workoutType()], read: [])
        } catch {
            // Status read below reflects actual authorization state.
        }
        let current = await status()
        if current.status == "authorized" {
            Task { await self.flush() }
        }
        return current
    }

    func enqueue(cid: Double, start: Double, end: Double) async -> EnqueuePayload {
        let result = await core.enqueue(cid: cid, start: start, end: end)
        switch result {
        case .queued:
            Task { await self.flush() }
            return EnqueuePayload(ok: true, reason: nil)
        case .duplicate:
            return EnqueuePayload(ok: true, reason: "duplicate")
        case .rejected(let reason):
            return EnqueuePayload(ok: false, reason: reason)
        case .writeFailed:
            return EnqueuePayload(ok: false, reason: "writeFailed")
        }
    }

    func disable() async -> StatusPayload {
        await stopSaving()
        _ = await core.disable()
        return await status()
    }

    func eraseAll() async -> HealthQueueCore.EraseResult {
        await stopSaving()
        return await core.eraseAll()
    }

    /// Stops the current save and waits for it (at most 3 s; Reset gives up after 5 s).
    private func stopSaving() async {
        stopCount += 1
        flushAgain = false
        var waited = 0
        while isFlushing && waited < 60 {
            try? await Task.sleep(nanoseconds: 50_000_000)
            waited += 1
        }
    }

    /// Flushes queued workouts one at a time. Keeps an entry on error and stops until next trigger.
    func flush() async {
        // A trigger that lands during a flush (the phone was just unlocked) must not be lost.
        guard !isFlushing else { flushAgain = true; return }
        isFlushing = true
        defer { isFlushing = false }
        repeat {
            flushAgain = false
            await flushOnce()
        } while flushAgain
    }

    private func flushOnce() async {
        let run = stopCount
        guard let store = hkStore, authorizationStatus() == "authorized" else {
            return
        }

        while run == stopCount, let entry = await core.nextPending() {
            guard authorizationStatus() == "authorized" else {
                _ = await core.setLastError("denied")
                return
            }
            do {
                try await saveWorkout(entry, store: store, run: run)
                // Couldn't record it: stop, or the same workout is sent again in a tight loop. The sync identifier covers the retry.
                guard await core.markSaved(cid: entry.cid) else { return }
            } catch is Stopped {
                return
            } catch let hkError as HKError {
                switch hkError.code {
                case .errorDatabaseInaccessible:
                    _ = await core.setLastError("locked")
                case .errorAuthorizationDenied, .errorAuthorizationNotDetermined:
                    _ = await core.setLastError("denied")
                default:
                    _ = await core.setLastError("saveFailed")
                }
                return
            } catch {
                _ = await core.setLastError("saveFailed")
                return
            }
        }
    }

    private func saveWorkout(_ entry: HealthQueueCore.Entry, store: HKHealthStore, run: Int) async throws {
        let config = HKWorkoutConfiguration()
        config.activityType = .traditionalStrengthTraining
        config.locationType = .indoor

        let builder = HKWorkoutBuilder(healthStore: store, configuration: config, device: nil)
        let startDate = Date(timeIntervalSince1970: entry.start / 1000.0)
        let endDate = Date(timeIntervalSince1970: entry.end / 1000.0)

        try await builder.beginCollection(at: startDate)
        let syncId = String(format: "gainpath-%.0f", entry.cid)
        try await builder.addMetadata([
            HKMetadataKeySyncIdentifier: syncId,
            HKMetadataKeySyncVersion: 1,
            HKMetadataKeyWorkoutBrandName: "GainPath"
        ])
        try await builder.endCollection(at: endDate)
        guard run == stopCount else {
            builder.discardWorkout()
            throw Stopped()
        }
        _ = try await builder.finishWorkout()
    }
}
