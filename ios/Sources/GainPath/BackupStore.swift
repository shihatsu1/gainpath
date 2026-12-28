import Foundation
import UIKit

/// iOS wrapper around `BackupStoreCore` using `Documents/Automatic Backups`
/// (included in normal device backups, visible in Files, protected until first unlock)
/// and guarding saves with a UIKit background task.
final class BackupStore: Sendable {
    typealias RecoveryPayload = BackupStoreCore.RecoveryPayload
    typealias EraseResult = BackupStoreCore.EraseResult

    private let core: BackupStoreCore

    init() {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
            .appendingPathComponent("Automatic Backups", isDirectory: true)
        self.core = BackupStoreCore(baseDirectory: dir)
    }

    func currentGeneration() async -> UInt64 {
        await core.currentGeneration()
    }

    func advanceGeneration() async -> UInt64 {
        await core.advanceGeneration()
    }

    func save(json: String, expectedGeneration: UInt64, keepPrevious: Bool = false) async -> Bool {
        let bgTask = await MainActor.run {
            UIApplication.shared.beginBackgroundTask(withName: "GainPathBackupSave")
        }
        defer {
            if bgTask != .invalid {
                Task { @MainActor in
                    UIApplication.shared.endBackgroundTask(bgTask)
                }
            }
        }
        return await core.save(json: json, expectedGeneration: expectedGeneration, keepPrevious: keepPrevious)
    }

    func readLatest() async -> String? {
        await core.readLatest()
    }

    func readRecovery() async -> RecoveryPayload? {
        await core.readRecovery()
    }

    func eraseAll(minGeneration: UInt64 = 0) async -> EraseResult {
        await core.eraseAll(minGeneration: minGeneration)
    }

    func retryPendingEraseIfNeeded() async {
        await core.retryPendingEraseIfNeeded()
    }
}
