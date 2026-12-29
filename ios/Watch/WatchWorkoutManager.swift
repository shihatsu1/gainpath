import Foundation
import HealthKit

/// Manages the watch-only HKWorkoutSession used strictly for live heart rate,
/// measured active energy, and keeping the app awake during a workout.
/// Always discards the workout — the iPhone is the sole Apple Health writer.
@MainActor
final class WatchWorkoutManager: NSObject, ObservableObject {
    @Published private(set) var heartRateBPM: Double?
    @Published private(set) var activeKcal: Double?
    @Published private(set) var isSessionRunning = false

    private let store: HKHealthStore?
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var maxDurationTask: Task<Void, Never>?

    private static let heartRateType = HKQuantityType(.heartRate)
    private static let activeEnergyType = HKQuantityType(.activeEnergyBurned)

    override init() {
        self.store = HKHealthStore.isHealthDataAvailable() ? HKHealthStore() : nil
        super.init()
    }

    /// Requests HealthKit permissions for the watch app.
    /// Refusal does not prevent logging sets.
    func requestAuthorization() async {
        guard let store, HKHealthStore.isHealthDataAvailable() else { return }
        let shareTypes: Set<HKSampleType> = [
            HKObjectType.workoutType(),
            Self.activeEnergyType
        ]
        let readTypes: Set<HKObjectType> = [
            Self.heartRateType,
            Self.activeEnergyType
        ]
        do {
            try await store.requestAuthorization(toShare: shareTypes, read: readTypes)
        } catch {
            // Logging still works without heart rate or energy.
        }
    }

    /// Attempts to recover an active workout session after a relaunch mid-workout.
    /// Restores dataSource and delegates, and counts the 12 h safety cap from the session's start date.
    /// Re-checks `shouldKeep` after awaiting; if ended or changed, ends and discards the recovered session.
    func recoverIfActive(shouldKeep: @escaping @MainActor () -> Bool = { true }) async {
        guard let store, session == nil, HKHealthStore.isHealthDataAvailable() else { return }
        do {
            if let recovered = try await store.recoverActiveWorkoutSession() {
                // Re-check after await in case a session was started or the workout ended/changed while recovering.
                guard self.session == nil, shouldKeep() else {
                    let rb = recovered.associatedWorkoutBuilder()
                    try? await rb.endCollection(at: Date())
                    rb.discardWorkout()
                    recovered.end()
                    return
                }
                let recoveredBuilder = recovered.associatedWorkoutBuilder()
                if recoveredBuilder.dataSource == nil {
                    recoveredBuilder.dataSource = HKLiveWorkoutDataSource(
                        healthStore: store,
                        workoutConfiguration: recovered.workoutConfiguration
                    )
                }
                attach(
                    session: recovered,
                    builder: recoveredBuilder,
                    startIfNeeded: false,
                    startDate: recovered.startDate
                )
            }
        } catch {
            // No active session to recover.
        }
    }

    func startSession(configuration: HKWorkoutConfiguration? = nil) {
        guard let store, session == nil, HKHealthStore.isHealthDataAvailable() else { return }
        let config = configuration ?? {
            let c = HKWorkoutConfiguration()
            c.activityType = .traditionalStrengthTraining
            c.locationType = .indoor
            return c
        }()
        do {
            let newSession = try HKWorkoutSession(healthStore: store, configuration: config)
            let newBuilder = newSession.associatedWorkoutBuilder()
            newBuilder.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: config)
            attach(session: newSession, builder: newBuilder, startIfNeeded: true, startDate: nil)
        } catch {
            // Session unavailable; logging continues without live metrics.
        }
    }

    func pause() {
        session?.pause()
    }

    func resume() {
        session?.resume()
    }

    /// Always discards the watch workout so Health never gets a duplicate entry.
    func endAndDiscard() {
        let activeBuilder = builder
        let activeSession = session
        clearHandles()
        heartRateBPM = nil
        activeKcal = nil

        activeBuilder?.endCollection(withEnd: Date()) { _, _ in
            activeBuilder?.discardWorkout()
        }
        activeSession?.end()
    }

    private func clearHandles() {
        maxDurationTask?.cancel()
        maxDurationTask = nil
        builder = nil
        session = nil
        isSessionRunning = false
    }

    func measuredKcal() -> Double? {
        guard let kcal = activeKcal, kcal.isFinite, kcal > 0, kcal <= 5000 else {
            return nil
        }
        return kcal
    }

    private func attach(session: HKWorkoutSession, builder: HKLiveWorkoutBuilder, startIfNeeded: Bool, startDate: Date?) {
        self.session = session
        self.builder = builder
        session.delegate = self
        builder.delegate = self
        isSessionRunning = true

        let effectiveStart: Date
        if startIfNeeded {
            heartRateBPM = nil
            activeKcal = nil
            let now = Date()
            effectiveStart = now
            session.startActivity(with: now)
            builder.beginCollection(withStart: now) { _, _ in }
        } else {
            effectiveStart = startDate ?? Date()
        }

        // Safety cap: always discard 12 hours after the session's start date.
        let remaining = effectiveStart.addingTimeInterval(12 * 60 * 60).timeIntervalSinceNow
        maxDurationTask?.cancel()
        if remaining <= 0 {
            endAndDiscard()
            return
        }
        maxDurationTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.endAndDiscard()
        }
    }

    fileprivate func updateStatistics(from builder: HKLiveWorkoutBuilder, types: Set<HKSampleType>) {
        if types.contains(Self.heartRateType),
           let stats = builder.statistics(for: Self.heartRateType),
           let quantity = stats.mostRecentQuantity() {
            let unit = HKUnit.count().unitDivided(by: .minute())
            let bpm = quantity.doubleValue(for: unit)
            if bpm.isFinite && bpm > 0 {
                heartRateBPM = bpm
            }
        }
        if types.contains(Self.activeEnergyType),
           let stats = builder.statistics(for: Self.activeEnergyType),
           let quantity = stats.sumQuantity() {
            let kcal = quantity.doubleValue(for: .kilocalorie())
            if kcal.isFinite && kcal > 0 {
                activeKcal = kcal
            }
        }
    }
}

extension WatchWorkoutManager: HKWorkoutSessionDelegate {
    nonisolated func workoutSession(
        _ workoutSession: HKWorkoutSession,
        didChangeTo toState: HKWorkoutSessionState,
        from fromState: HKWorkoutSessionState,
        date: Date
    ) {
        Task { @MainActor [weak self] in
            guard let self, self.session === workoutSession else { return }
            switch toState {
            case .running, .prepared, .paused:
                self.isSessionRunning = true
            case .ended:
                self.clearHandles()
            case .stopped:
                self.isSessionRunning = false
            default:
                break
            }
        }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        Task { @MainActor [weak self] in
            guard let self, self.session === workoutSession else { return }
            self.clearHandles()
        }
    }
}

extension WatchWorkoutManager: HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutBuilder(
        _ workoutBuilder: HKLiveWorkoutBuilder,
        didCollectDataOf collectedTypes: Set<HKSampleType>
    ) {
        Task { @MainActor [weak self] in
            guard let self, self.builder === workoutBuilder else { return }
            self.updateStatistics(from: workoutBuilder, types: collectedTypes)
        }
    }

    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}
}
