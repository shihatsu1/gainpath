import HealthKit
import SwiftUI
import WatchKit

final class GainPathWatchAppDelegate: NSObject, WKApplicationDelegate {
    func handle(_ workoutConfiguration: HKWorkoutConfiguration) {
        Task { @MainActor in
            WatchStore.shared.activate()
            WatchStore.shared.handleWorkoutConfiguration(workoutConfiguration)
        }
    }

    func handleActiveWorkoutRecovery() {
        Task { @MainActor in
            WatchStore.shared.activate()
            await WatchStore.shared.recoverActiveWorkout()
        }
    }
}

@main
struct GainPathWatchApp: App {
    @WKApplicationDelegateAdaptor(GainPathWatchAppDelegate.self) private var delegate
    @StateObject private var store = WatchStore.shared
    @Environment(\.scenePhase) private var scenePhase

    init() {
        WatchStore.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            ContentView(store: store)
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        store.onBecomeActive()
                    } else if newPhase == .background {
                        store.onResignActive()
                    }
                }
        }
    }
}
