import Foundation
import HealthKit

/// Apple Health workout saver and live metrics reader backed by `HealthQueueCore`.
/// Reads only heart rate and active energy for a workout's start..end period (never stored by GainPath).
/// Links existing Health samples when authorized and never creates or writes energy samples.
actor HealthStore {
    private static let activeEnergyType = HKQuantityType(.activeEnergyBurned)
    private static let heartRateType = HKQuantityType(.heartRate)
    private static let bpmUnit = HKUnit.count().unitDivided(by: .minute())

    struct StatusPayload: Sendable {
        let status: String
        let pending: Int
        let lastError: String?
    }

    struct EnqueuePayload: Sendable {
        let ok: Bool
        let reason: String?
    }

    struct MetricsPayload: Sendable {
        let kcal: Double?
        let hrAvg: Double?
        let hrMax: Double?

        static let empty = MetricsPayload(kcal: nil, hrAvg: nil, hrMax: nil)
    }

    private let core: HealthQueueCore
    private let hkStore: HKHealthStore?
    private var isFlushing = false
    private var flushAgain = false
    /// Bumped by disable and Reset: a save already under way stops before anything reaches Health.
    private var stopCount = 0
    private var disabledInMemory = false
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

    func setSavingEnabled(_ enabled: Bool) async {
        disabledInMemory = !enabled
        await core.setEnabled(enabled)
        if enabled {
            Task { await self.flush() }
        } else {
            await stopSaving()
        }
    }

    func requestAuthorization(enableSaving: Bool = false) async -> StatusPayload {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else {
            return await status()
        }
        do {
            try await store.requestAuthorization(
                toShare: [HKObjectType.workoutType(), Self.activeEnergyType, Self.heartRateType],
                read: [Self.heartRateType, Self.activeEnergyType]
            )
        } catch {
            // Status read below reflects actual authorization state.
        }
        let current = await status()
        if enableSaving && current.status == "authorized" {
            disabledInMemory = false
            await core.setEnabled(true)
            Task { await self.flush() }
        }
        return current
    }

    func metrics(start: Double, end: Double) async -> MetricsPayload {
        guard let store = hkStore,
              HKHealthStore.isHealthDataAvailable(),
              start.isFinite, end.isFinite, end > start else {
            return .empty
        }
        let startDate = Date(timeIntervalSince1970: start / 1000.0)
        let endDate = Date(timeIntervalSince1970: end / 1000.0)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [.strictStartDate, .strictEndDate])

        let kcal = await queryEnergySum(store: store, predicate: predicate)
        let hr = await queryHeartRateStats(store: store, predicate: predicate)
        return MetricsPayload(kcal: kcal, hrAvg: hr.avg, hrMax: hr.max)
    }

    private func queryEnergySum(store: HKHealthStore, predicate: NSPredicate) async -> Double? {
        await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: Self.activeEnergyType,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum
            ) { _, stats, _ in
                guard let q = stats?.sumQuantity() else {
                    continuation.resume(returning: nil)
                    return
                }
                let kcal = q.doubleValue(for: .kilocalorie())
                continuation.resume(returning: (kcal.isFinite && kcal > 0) ? kcal : nil)
            }
            store.execute(query)
        }
    }

    private func queryHeartRateStats(store: HKHealthStore, predicate: NSPredicate) async -> (avg: Double?, max: Double?) {
        await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: Self.heartRateType,
                quantitySamplePredicate: predicate,
                options: [.discreteAverage, .discreteMax]
            ) { _, stats, _ in
                let avgRaw = stats?.averageQuantity()?.doubleValue(for: Self.bpmUnit)
                let maxRaw = stats?.maximumQuantity()?.doubleValue(for: Self.bpmUnit)
                let avg = avgRaw.flatMap { ($0.isFinite && $0 > 0) ? $0 : nil }
                let max = maxRaw.flatMap { ($0.isFinite && $0 > 0) ? $0 : nil }
                continuation.resume(returning: (avg: avg, max: max))
            }
            store.execute(query)
        }
    }

    private func querySamples(type: HKQuantityType, store: HKHealthStore, predicate: NSPredicate) async -> [HKQuantitySample] {
        await withCheckedContinuation { continuation in
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
            let query = HKSampleQuery(
                sampleType: type,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [sort]
            ) { _, samples, _ in
                let out = (samples as? [HKQuantitySample]) ?? []
                continuation.resume(returning: out)
            }
            store.execute(query)
        }
    }

    func enqueue(cid: Double, start: Double, end: Double, kcal: Double? = nil) async -> EnqueuePayload {
        guard !disabledInMemory, await core.isEnabledForFlush() else {
            return EnqueuePayload(ok: false, reason: "off")
        }
        let result = await core.enqueue(cid: cid, start: start, end: end, kcal: kcal)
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

    func disable() async -> (ok: Bool, status: StatusPayload) {
        disabledInMemory = true
        await core.setEnabled(false)
        await stopSaving()
        let cleared = await core.disable()
        let st = await status()
        return (ok: cleared, status: st)
    }

    func eraseAll() async -> HealthQueueCore.EraseResult {
        disabledInMemory = true
        await core.setEnabled(false)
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
        guard !disabledInMemory,
              await core.isEnabledForFlush(),
              let store = hkStore,
              authorizationStatus() == "authorized" else {
            return
        }

        while run == stopCount, !disabledInMemory, await core.isEnabledForFlush(), let entry = await core.nextPendingIfEnabled() {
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
        let startDate = Date(timeIntervalSince1970: entry.start / 1000.0)
        let endDate = Date(timeIntervalSince1970: entry.end / 1000.0)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [.strictStartDate, .strictEndDate])

        let canShareEnergy = store.authorizationStatus(for: Self.activeEnergyType) == .sharingAuthorized
        let canShareHR = store.authorizationStatus(for: Self.heartRateType) == .sharingAuthorized

        var energySamples: [HKQuantitySample] = canShareEnergy
            ? await querySamples(type: Self.activeEnergyType, store: store, predicate: predicate)
            : []
        var hrSamples: [HKQuantitySample] = canShareHR
            ? await querySamples(type: Self.heartRateType, store: store, predicate: predicate)
            : []

        // Watch samples can sync late. For freshly finished workouts, wait up to 60 s while awake
        // until both types that may be shared have samples; query errors count as "none" and the
        // workout is still saved.
        let nowMs = Date().timeIntervalSince1970 * 1000.0
        func missingAny() -> Bool {
            (canShareEnergy && energySamples.isEmpty) || (canShareHR && hrSamples.isEmpty)
        }
        if (canShareEnergy || canShareHR),
           missingAny(),
           (nowMs - entry.end) < 120_000 {
            let deadline = Date().addingTimeInterval(60)
            while run == stopCount && Date() < deadline && missingAny() {
                let remaining = deadline.timeIntervalSinceNow
                let step = min(10.0, max(0.0, remaining))
                if step <= 0 { break }
                try? await Task.sleep(nanoseconds: UInt64(step * 1_000_000_000))
                guard run == stopCount else { throw Stopped() }
                if canShareEnergy && energySamples.isEmpty {
                    energySamples = await querySamples(type: Self.activeEnergyType, store: store, predicate: predicate)
                }
                if canShareHR && hrSamples.isEmpty {
                    hrSamples = await querySamples(type: Self.heartRateType, store: store, predicate: predicate)
                }
            }
        }

        // Only link existing heartRate and activeEnergyBurned samples; never write an energy sample.
        var toAttach: [HKSample] = []
        if canShareHR && !hrSamples.isEmpty {
            toAttach.append(contentsOf: hrSamples)
        }
        if canShareEnergy && !energySamples.isEmpty {
            toAttach.append(contentsOf: energySamples)
        }

        if !toAttach.isEmpty {
            do {
                try await buildAndFinishWorkout(entry: entry, store: store, startDate: startDate, endDate: endDate, samples: toAttach, run: run)
                return
            } catch is Stopped {
                throw Stopped()
            } catch {
                // Attaching samples failed: fall back to saving the workout without samples
                // so a workout is never lost over this.
            }
        }

        try await buildAndFinishWorkout(entry: entry, store: store, startDate: startDate, endDate: endDate, samples: [], run: run)
    }

    private func buildAndFinishWorkout(
        entry: HealthQueueCore.Entry,
        store: HKHealthStore,
        startDate: Date,
        endDate: Date,
        samples: [HKSample],
        run: Int
    ) async throws {
        let config = HKWorkoutConfiguration()
        config.activityType = .traditionalStrengthTraining
        config.locationType = .indoor

        let builder = HKWorkoutBuilder(healthStore: store, configuration: config, device: nil)
        guard run == stopCount, !disabledInMemory, await core.isEnabledForFlush() else {
            throw Stopped()
        }
        try await builder.beginCollection(at: startDate)
        let syncId = String(format: "gainpath-%.0f", entry.cid)
        try await builder.addMetadata([
            HKMetadataKeySyncIdentifier: syncId,
            HKMetadataKeySyncVersion: 1,
            HKMetadataKeyWorkoutBrandName: "GainPath"
        ])
        if !samples.isEmpty {
            do {
                try await builder.addSamples(samples)
            } catch {
                builder.discardWorkout()
                throw error
            }
        }
        try await builder.endCollection(at: endDate)
        guard run == stopCount, !disabledInMemory, await core.isEnabledForFlush() else {
            builder.discardWorkout()
            throw Stopped()
        }
        _ = try await builder.finishWorkout()
    }
}
