import Foundation
import HealthKit

/// Two-way Apple Health sync for body measurements backed by `HealthBodyCore`.
/// Handles exactly six types: bodyMass, bodyFatPercentage, bodyMassIndex,
/// leanBodyMass, waistCircumference and height. No background delivery.
actor HealthBodyStore {
    struct StatusPayload: Sendable {
        let status: String
        let enabled: Bool
        let writeDenied: Bool
        let pending: Int
        let lastError: String?
    }

    struct PullPayload: Sendable {
        let ok: Bool
        let status: String
        let writeDenied: Bool
        let emptyRead: Bool
        let pending: Int
        let updates: [HealthBodyCore.BodySample]
        let ownSamples: [HealthBodyCore.BodySample]
        let deletedUuids: [String]
        let ownDeletedKeys: [OwnDeletedKey]
        let nextAnchors: [String: String]
    }

    struct OwnDeletedKey: Sendable {
        let field: String
        let dk: String
        let uuid: String
    }

    struct DayRequest: Sendable {
        let field: String
        let dk: String
    }

    struct PushItem: Sendable {
        let type: String
        let field: String
        let dk: String
        let value: Double
        let at: Double
        let ver: Double
        let syncId: String
        let isCalc: Bool?
    }

    struct DeleteItem: Sendable {
        let type: String
        let field: String
        let dk: String
        let syncId: String
    }

    private struct PageResult: Sendable {
        let samples: [HealthBodyCore.BodySample]
        let deletedUuids: [String]
        let nextAnchorBase64: String?
        let count: Int
        let failed: Bool
    }

    private let core: HealthBodyCore
    private let hkStore: HKHealthStore?
    private let ownBundleId: String
    private var observerQueries: [HKObserverQuery] = []
    private var onObserverChange: (@Sendable () -> Void)?
    private var isFlushing = false
    private var flushAgain = false
    private var stopCount = 0

    init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = appSupport.appendingPathComponent("GainPath", isDirectory: true)
        self.core = HealthBodyCore(baseDirectory: dir)
        self.hkStore = HKHealthStore.isHealthDataAvailable() ? HKHealthStore() : nil
        self.ownBundleId = Bundle.main.bundleIdentifier ?? "io.github.shihatsu1.gainpath"
    }

    func registerObserverCallback(_ cb: @escaping @Sendable () -> Void) {
        self.onObserverChange = cb
    }

    private static func quantityType(for name: String) -> HKQuantityType? {
        switch name {
        case "bodyMass": return HKQuantityType(.bodyMass)
        case "bodyFatPercentage": return HKQuantityType(.bodyFatPercentage)
        case "bodyMassIndex": return HKQuantityType(.bodyMassIndex)
        case "leanBodyMass": return HKQuantityType(.leanBodyMass)
        case "waistCircumference": return HKQuantityType(.waistCircumference)
        case "height": return HKQuantityType(.height)
        default: return nil
        }
    }

    private static func hkUnit(for name: String) -> HKUnit {
        switch name {
        case "bodyMass", "leanBodyMass": return .gramUnit(with: .kilo)
        case "bodyFatPercentage": return .percent()
        case "bodyMassIndex": return .count()
        case "waistCircumference", "height": return .meterUnit(with: .centi)
        default: return .count()
        }
    }

    private static var allHKTypes: Set<HKQuantityType> {
        var out = Set<HKQuantityType>()
        for name in HealthBodyCore.allTypes {
            if let t = quantityType(for: name) { out.insert(t) }
        }
        return out
    }

    private static func formatSampleValue(typeName: String, rawVal: Double) -> Double {
        if typeName == "bodyFatPercentage" {
            return HealthBodyCore.fatFromHealth(rawVal)
        }
        if typeName == "bodyMass" || typeName == "leanBodyMass" {
            return HealthBodyCore.round3(rawVal)
        }
        return HealthBodyCore.round1(rawVal)
    }

    private func writeDeniedAny() -> Bool {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else { return false }
        for name in HealthBodyCore.allTypes {
            if let qt = Self.quantityType(for: name),
               store.authorizationStatus(for: qt) == .sharingDenied {
                return true
            }
        }
        return false
    }

    private func overallStatus() -> String {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else { return "unavailable" }
        var anyAuth = false
        var anyDenied = false
        for name in HealthBodyCore.allTypes {
            guard let qt = Self.quantityType(for: name) else { continue }
            switch store.authorizationStatus(for: qt) {
            case .sharingAuthorized: anyAuth = true
            case .sharingDenied: anyDenied = true
            default: break
            }
        }
        if anyAuth { return "authorized" }
        if anyDenied { return "denied" }
        return "notDetermined"
    }

    func status() async -> StatusPayload {
        let snap = await core.snapshot()
        return StatusPayload(
            status: overallStatus(),
            enabled: await core.isEnabled(),
            writeDenied: writeDeniedAny(),
            pending: snap.pendingCount,
            lastError: snap.lastError
        )
    }

    func requestAuthorization() async -> StatusPayload {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else {
            return await status()
        }
        let types = Self.allHKTypes
        do {
            try await store.requestAuthorization(toShare: types, read: Set(types.map { $0 as HKObjectType }))
        } catch {
            // Status reflects actual authorization state.
        }
        return await status()
    }

    func setEnabled(_ enabled: Bool) async -> StatusPayload {
        await core.setEnabled(enabled)
        if enabled {
            startObservers()
            Task { await self.flush() }
        } else {
            stopCount += 1
            flushAgain = false
            stopObservers()
            _ = await core.disable()
        }
        return await status()
    }

    func startObserversIfEnabled() async {
        guard await core.isEnabled() else { return }
        startObservers()
    }

    private func startObservers() {
        guard observerQueries.isEmpty,
              let store = hkStore,
              HKHealthStore.isHealthDataAvailable() else { return }
        let cb = self.onObserverChange
        for name in HealthBodyCore.allTypes {
            guard let qt = Self.quantityType(for: name) else { continue }
            let query = HKObserverQuery(sampleType: qt, predicate: nil) { _, completion, error in
                if error == nil {
                    cb?()
                }
                completion()
            }
            observerQueries.append(query)
            store.execute(query)
        }
    }

    private func stopObservers() {
        guard let store = hkStore else {
            observerQueries.removeAll()
            return
        }
        for q in observerQueries {
            store.stop(q)
        }
        observerQueries.removeAll()
    }

    func ackAnchors(_ anchors: [String: String], removeOwnUuids: [String] = []) async -> Bool {
        await core.ackAnchors(anchors, removeOwnUuids: removeOwnUuids)
    }

    /// Reads deltas in pages (1000 per page) for all 6 types without advancing persisted anchors.
    func pull(clientAnchors: [String: String], rescan: Bool = false) async -> PullPayload {
        let st = overallStatus()
        let denied = writeDeniedAny()
        let snap = await core.snapshot()
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable(), await core.isEnabled() else {
            return PullPayload(
                ok: false,
                status: st,
                writeDenied: denied,
                emptyRead: false,
                pending: snap.pendingCount,
                updates: [],
                ownSamples: [],
                deletedUuids: [],
                ownDeletedKeys: [],
                nextAnchors: [:]
            )
        }

        let storedAnchors = await core.anchors()
        var allSamples: [HealthBodyCore.BodySample] = []
        var allDeleted: [String] = []
        var nextAnchors: [String: String] = [:]
        var totalAdded = 0
        var anyAnchorBefore = false
        var anyFailed = false

        for typeName in HealthBodyCore.allTypes {
            guard let qt = Self.quantityType(for: typeName),
                  let fieldName = HealthBodyCore.fieldName(for: typeName) else { continue }
            let anchorStr = rescan ? nil : (clientAnchors[typeName] ?? storedAnchors[typeName])
            var anchor = Self.decodeAnchor(anchorStr)
            if anchor != nil { anyAnchorBefore = true }

            var pages = 0
            while pages < 200 {
                pages += 1
                let page = await queryAnchoredPage(
                    store: store,
                    typeName: typeName,
                    fieldName: fieldName,
                    quantityType: qt,
                    anchor: anchor
                )
                if page.failed {
                    anyFailed = true
                    break
                }
                allSamples.append(contentsOf: page.samples)
                allDeleted.append(contentsOf: page.deletedUuids)
                totalAdded += page.count
                if let b64 = page.nextAnchorBase64 {
                    nextAnchors[typeName] = b64
                    anchor = Self.decodeAnchor(b64)
                }
                if page.count < 1000 { break }
            }
        }

        let picked = HealthBodyCore.pickNewestPerDay(samples: allSamples, ownBundleId: ownBundleId)

        var ownDeletedKeys: [OwnDeletedKey] = []
        for uuid in allDeleted {
            if let key = await core.ownUuidKey(uuid) {
                let parts = key.split(separator: ":", maxSplits: 1)
                if parts.count == 2 {
                    ownDeletedKeys.append(OwnDeletedKey(field: String(parts[0]), dk: String(parts[1]), uuid: uuid))
                }
            }
        }

        let emptyRead = HealthBodyCore.isEmptyRead(
            anyFailed: anyFailed,
            anyAnchorBefore: anyAnchorBefore,
            totalAdded: totalAdded,
            deletedCount: allDeleted.count
        )
        return PullPayload(
            ok: true,
            status: st,
            writeDenied: denied,
            emptyRead: emptyRead,
            pending: snap.pendingCount,
            updates: picked.foreign,
            ownSamples: picked.own,
            deletedUuids: allDeleted,
            ownDeletedKeys: ownDeletedKeys,
            nextAnchors: nextAnchors
        )
    }

    /// Queries newest foreign sample for each requested (field, dk) pair.
    func newestForeign(for requests: [DayRequest]) async -> (ok: Bool, samples: [HealthBodyCore.BodySample]) {
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable(), await core.isEnabled() else {
            return (false, [])
        }
        var out: [HealthBodyCore.BodySample] = []
        for req in requests {
            guard let typeName = HealthBodyCore.typeName(for: req.field),
                  let qt = Self.quantityType(for: typeName),
                  let bounds = HealthBodyCore.dayBounds(for: req.dk) else { continue }
            let predicate = HKQuery.predicateForSamples(withStart: bounds.start, end: bounds.end, options: [])
            guard let samples = await queryObjectsChecked(store: store, quantityType: qt, predicate: predicate) else {
                return (false, [])
            }
            let unit = Self.hkUnit(for: typeName)
            var converted: [HealthBodyCore.BodySample] = []
            converted.reserveCapacity(samples.count)
            for s in samples {
                let rawVal = s.quantity.doubleValue(for: unit)
                let val = Self.formatSampleValue(typeName: typeName, rawVal: rawVal)
                let dk = HealthBodyCore.localDk(from: s.startDate)
                guard dk == req.dk else { continue }
                let at = s.startDate.timeIntervalSince1970 * 1000.0
                let syncId = s.metadata?[HKMetadataKeySyncIdentifier] as? String
                let srcBundle = s.sourceRevision.source.bundleIdentifier
                converted.append(HealthBodyCore.BodySample(
                    type: typeName,
                    field: req.field,
                    dk: dk,
                    value: val,
                    at: at,
                    uuid: s.uuid.uuidString,
                    sourceBundleId: srcBundle,
                    syncId: syncId
                ))
            }
            let picked = HealthBodyCore.pickNewestPerDay(samples: converted, ownBundleId: ownBundleId)
            if let best = picked.foreign.first {
                out.append(best)
            }
        }
        return (true, out)
    }

    private func queryAnchoredPage(
        store: HKHealthStore,
        typeName: String,
        fieldName: String,
        quantityType: HKQuantityType,
        anchor: HKQueryAnchor?
    ) async -> PageResult {
        let unit = Self.hkUnit(for: typeName)
        return await withCheckedContinuation { continuation in
            let query = HKAnchoredObjectQuery(
                type: quantityType,
                predicate: nil,
                anchor: anchor,
                limit: 1000
            ) { _, samples, deletedObjects, newAnchor, error in
                if error != nil {
                    continuation.resume(returning: PageResult(samples: [], deletedUuids: [], nextAnchorBase64: nil, count: 0, failed: true))
                    return
                }
                let qSamples = (samples as? [HKQuantitySample]) ?? []
                var out: [HealthBodyCore.BodySample] = []
                out.reserveCapacity(qSamples.count)
                for s in qSamples {
                    let rawVal = s.quantity.doubleValue(for: unit)
                    let val = Self.formatSampleValue(typeName: typeName, rawVal: rawVal)
                    let dk = HealthBodyCore.localDk(from: s.startDate)
                    let at = s.startDate.timeIntervalSince1970 * 1000.0
                    let syncId = s.metadata?[HKMetadataKeySyncIdentifier] as? String
                    let srcBundle = s.sourceRevision.source.bundleIdentifier
                    out.append(HealthBodyCore.BodySample(
                        type: typeName,
                        field: fieldName,
                        dk: dk,
                        value: val,
                        at: at,
                        uuid: s.uuid.uuidString,
                        sourceBundleId: srcBundle,
                        syncId: syncId
                    ))
                }
                let delUuids = (deletedObjects ?? []).map { $0.uuid.uuidString }
                let nextB64 = newAnchor.flatMap { Self.encodeAnchor($0) }
                continuation.resume(returning: PageResult(
                    samples: out,
                    deletedUuids: delUuids,
                    nextAnchorBase64: nextB64,
                    count: qSamples.count,
                    failed: false
                ))
            }
            store.execute(query)
        }
    }

    func enqueueUpserts(_ items: [PushItem]) async {
        for item in items {
            _ = await core.enqueueUpsert(
                type: item.type,
                field: item.field,
                dk: item.dk,
                value: item.value,
                at: item.at,
                ver: item.ver,
                syncId: item.syncId,
                isCalc: item.isCalc
            )
        }
        Task { await self.flush() }
    }

    func enqueueDeletes(_ items: [DeleteItem]) async {
        for item in items {
            _ = await core.enqueueDelete(
                type: item.type,
                field: item.field,
                dk: item.dk,
                syncId: item.syncId
            )
        }
        Task { await self.flush() }
    }

    func flush() async {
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
        guard let store = hkStore, HKHealthStore.isHealthDataAvailable() else { return }
        let ops = await core.pendingOpsIfEnabled()
        var skippedTypes = Set<String>()
        var deniedHit = false
        var saveFailedHit = false

        for op in ops {
            guard run == stopCount, await core.isEnabled() else { return }
            guard let qt = Self.quantityType(for: op.type) else {
                _ = await core.markDone(syncId: op.syncId, at: op.at, ver: op.ver)
                continue
            }
            if skippedTypes.contains(op.type) { continue }
            if store.authorizationStatus(for: qt) != .sharingAuthorized {
                skippedTypes.insert(op.type)
                deniedHit = true
                continue
            }
            do {
                if op.kind == "upsert", let val = op.value {
                    try await saveSample(op: op, value: val, quantityType: qt, store: store)
                } else if op.kind == "delete" {
                    try await deleteOwnSample(op: op, quantityType: qt, store: store)
                }
                _ = await core.markDone(syncId: op.syncId, at: op.at, ver: op.ver)
            } catch let hkError as HKError {
                switch hkError.code {
                case .errorDatabaseInaccessible:
                    _ = await core.setLastError("locked")
                    return
                case .errorAuthorizationDenied, .errorAuthorizationNotDetermined:
                    skippedTypes.insert(op.type)
                    deniedHit = true
                    continue
                default:
                    saveFailedHit = true
                    continue
                }
            } catch {
                saveFailedHit = true
                continue
            }
        }

        if deniedHit {
            _ = await core.setLastError("denied")
        } else if saveFailedHit {
            _ = await core.setLastError("saveFailed")
        } else {
            _ = await core.setLastError(nil)
        }
    }

    private func hasForeignSampleOnDay(typeName: String, dk: String, quantityType: HKQuantityType, store: HKHealthStore) async throws -> Bool {
        guard let bounds = HealthBodyCore.dayBounds(for: dk) else { return false }
        let predicate = HKQuery.predicateForSamples(withStart: bounds.start, end: bounds.end, options: [])
        let samples = try await queryObjects(store: store, quantityType: quantityType, predicate: predicate)
        for sample in samples {
            guard HealthBodyCore.localDk(from: sample.startDate) == dk else { continue }
            let isOwn = HealthBodyCore.isOwnSample(
                sourceBundleId: sample.sourceRevision.source.bundleIdentifier,
                syncId: sample.metadata?[HKMetadataKeySyncIdentifier] as? String,
                ownBundleId: ownBundleId
            )
            if !isOwn { return true }
        }
        return false
    }

    private func saveSample(op: HealthBodyCore.BodyOp, value: Double, quantityType: HKQuantityType, store: HKHealthStore) async throws {
        if op.type == "bodyMassIndex" && op.isCalc == true {
            if try await hasForeignSampleOnDay(typeName: op.type, dk: op.dk, quantityType: quantityType, store: store) {
                return
            }
        }
        let unit = Self.hkUnit(for: op.type)
        let hkVal = op.type == "bodyFatPercentage" ? HealthBodyCore.fatToHealth(value) : value
        let quantity = HKQuantity(unit: unit, doubleValue: hkVal)
        let date = Date(timeIntervalSince1970: op.at / 1000.0)
        let version = max(1, Int(op.ver.rounded()))
        let metadata: [String: Any] = [
            HKMetadataKeySyncIdentifier: op.syncId,
            HKMetadataKeySyncVersion: version,
            HKMetadataKeyWasUserEntered: true
        ]
        let sample = HKQuantitySample(type: quantityType, quantity: quantity, start: date, end: date, metadata: metadata)
        try await store.save(sample)
        _ = await core.recordOwnUuid(sample.uuid.uuidString, field: op.field, dk: op.dk)
    }

    private func deleteOwnSample(op: HealthBodyCore.BodyOp, quantityType: HKQuantityType, store: HKHealthStore) async throws {
        // Clearing height deletes all of our own height samples, whatever their day.
        let predicate: NSPredicate? = op.type == "height"
            ? nil
            : HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncIdentifier, allowedValues: [op.syncId])
        let ownSamples = try await queryObjects(store: store, quantityType: quantityType, predicate: predicate)
        for sample in ownSamples {
            let matchesOwn = HealthBodyCore.isOwnSample(
                sourceBundleId: sample.sourceRevision.source.bundleIdentifier,
                syncId: sample.metadata?[HKMetadataKeySyncIdentifier] as? String,
                ownBundleId: ownBundleId
            )
            guard matchesOwn else { continue }
            try await store.delete(sample)
            await core.removeOwnUuid(sample.uuid.uuidString)
        }
    }

    private func queryObjects(store: HKHealthStore, quantityType: HKQuantityType, predicate: NSPredicate?) async throws -> [HKQuantitySample] {
        try await withCheckedThrowingContinuation { continuation in
            let query = HKSampleQuery(sampleType: quantityType, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, samples, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: (samples as? [HKQuantitySample]) ?? [])
                }
            }
            store.execute(query)
        }
    }

    private func queryObjectsChecked(store: HKHealthStore, quantityType: HKQuantityType, predicate: NSPredicate) async -> [HKQuantitySample]? {
        await withCheckedContinuation { continuation in
            let query = HKSampleQuery(sampleType: quantityType, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, samples, error in
                if error != nil {
                    continuation.resume(returning: nil)
                } else {
                    continuation.resume(returning: (samples as? [HKQuantitySample]) ?? [])
                }
            }
            store.execute(query)
        }
    }

    func eraseAll() async -> HealthBodyCore.EraseResult {
        stopCount += 1
        flushAgain = false
        stopObservers()
        return await core.eraseAll()
    }

    private static func encodeAnchor(_ anchor: HKQueryAnchor) -> String? {
        guard let data = try? NSKeyedArchiver.archivedData(withRootObject: anchor, requiringSecureCoding: true) else {
            return nil
        }
        return data.base64EncodedString()
    }

    private static func decodeAnchor(_ base64: String?) -> HKQueryAnchor? {
        guard let base64, !base64.isEmpty,
              let data = Data(base64Encoded: base64),
              let anchor = try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data) else {
            return nil
        }
        return anchor
    }
}
