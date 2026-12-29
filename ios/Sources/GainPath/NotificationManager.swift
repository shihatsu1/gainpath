import Foundation
import UserNotifications

/// Manages the local rest timer notification and the provisioning-profile expiry reminder.
/// All schedule/cancel state is serialized with a monotonic request token so older async
/// callbacks (settings or permission) cannot override a newer schedule or cancel.
final class NotificationManager: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    static let shared = NotificationManager()

    private let restIdentifier = "io.github.shihatsu1.gainpath.rest"
    private let holdIdentifier = "io.github.shihatsu1.gainpath.hold"
    private let signingIdentifier = "io.github.shihatsu1.gainpath.signing-expiry"
    private let center = UNUserNotificationCenter.current()
    private let queue = DispatchQueue(label: "io.github.shihatsu1.gainpath.notifications")
    private var restToken: UInt64 = 0
    private var holdToken: UInt64 = 0

    private override init() {
        super.init()
    }

    func configure() {
        center.delegate = self
    }

    // In the foreground the web app plays its own beep/vibration, so show nothing.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([])
    }

    func scheduleRest(at timestampMs: Double, title: String, body: String, sound: Bool) {
        let fireDate = Date(timeIntervalSince1970: timestampMs / 1000.0)
        queue.async { [weak self] in
            guard let self else { return }
            self.restToken &+= 1
            let token = self.restToken

            let interval = fireDate.timeIntervalSinceNow
            guard interval > 0.5 else {
                self.center.removePendingNotificationRequests(withIdentifiers: [self.restIdentifier])
                return
            }

            // Permission is requested on the first rest start, never at launch.
            self.center.getNotificationSettings { [weak self] settings in
                let status = settings.authorizationStatus
                guard let self else { return }
                self.queue.async { [weak self] in
                    guard let self, token == self.restToken else { return }
                    switch status {
                    case .authorized, .provisional, .ephemeral:
                        let remaining = fireDate.timeIntervalSinceNow
                        if remaining > 0.5 {
                            self.addRestRequest(interval: remaining, title: title, body: body, sound: sound)
                        }
                    default:
                        // Do not prompt automatically here; the web UI explains first and calls requestAuthorization.
                        break
                    }
                }
            }
        }
    }

    func scheduleHold(at timestampMs: Double, title: String, body: String, sound: Bool) {
        let fireDate = Date(timeIntervalSince1970: timestampMs / 1000.0)
        queue.async { [weak self] in
            guard let self else { return }
            self.holdToken &+= 1
            let token = self.holdToken

            let interval = fireDate.timeIntervalSinceNow
            guard interval > 0.5 else {
                self.center.removePendingNotificationRequests(withIdentifiers: [self.holdIdentifier])
                return
            }

            self.center.getNotificationSettings { [weak self] settings in
                let status = settings.authorizationStatus
                guard let self else { return }
                self.queue.async { [weak self] in
                    guard let self, token == self.holdToken else { return }
                    switch status {
                    case .authorized, .provisional, .ephemeral:
                        let remaining = fireDate.timeIntervalSinceNow
                        if remaining > 0.5 {
                            self.addRequest(identifier: self.holdIdentifier, interval: remaining, title: title, body: body, sound: sound)
                        }
                    default:
                        break
                    }
                }
            }
        }
    }

    private func addRestRequest(interval: TimeInterval, title: String, body: String, sound: Bool) {
        addRequest(identifier: restIdentifier, interval: interval, title: title, body: body, sound: sound)
    }

    private func addRequest(identifier: String, interval: TimeInterval, title: String, body: String, sound: Bool) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        if sound {
            content.sound = .default
        }

        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)
        center.removePendingNotificationRequests(withIdentifiers: [identifier])
        center.add(request, withCompletionHandler: nil)
    }

    func getAuthorizationStatus(completion: @escaping @Sendable (String) -> Void) {
        center.getNotificationSettings { settings in
            let status: String
            switch settings.authorizationStatus {
            case .authorized: status = "authorized"
            case .provisional: status = "provisional"
            case .ephemeral: status = "ephemeral"
            case .denied: status = "denied"
            case .notDetermined: status = "notDetermined"
            @unknown default: status = "unknown"
            }
            completion(status)
        }
    }

    func requestAuthorization(completion: @escaping @Sendable (Bool) -> Void) {
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            if granted {
                self?.refreshSigningExpiryReminder()
            }
            completion(granted)
        }
    }

    func cancelRest() {
        queue.async { [weak self] in
            guard let self else { return }
            self.restToken &+= 1
            self.center.removePendingNotificationRequests(withIdentifiers: [self.restIdentifier])
        }
    }

    func cancelHold() {
        queue.async { [weak self] in
            guard let self else { return }
            self.holdToken &+= 1
            self.center.removePendingNotificationRequests(withIdentifiers: [self.holdIdentifier])
        }
    }

    func cancelAll() {
        queue.async { [weak self] in
            guard let self else { return }
            self.restToken &+= 1
            self.holdToken &+= 1
            self.center.removePendingNotificationRequests(withIdentifiers: [self.restIdentifier, self.holdIdentifier, self.signingIdentifier])
        }
    }

    /// Refreshes the signing expiry reminder 24 h before `ExpirationDate` in `embedded.mobileprovision`.
    /// Only schedules when notification permission is already granted.
    func refreshSigningExpiryReminder() {
        queue.async { [weak self] in
            guard let self else { return }
            self.center.getNotificationSettings { [weak self] settings in
                let status = settings.authorizationStatus
                guard let self else { return }
                self.queue.async { [weak self] in
                    guard let self else { return }
                    guard status == .authorized || status == .provisional else {
                        return
                    }
                    guard let expiration = Self.readProvisionExpirationDate() else {
                        self.center.removePendingNotificationRequests(withIdentifiers: [self.signingIdentifier])
                        return
                    }
                    let reminderDate = expiration.addingTimeInterval(-24 * 60 * 60)
                    let interval = reminderDate.timeIntervalSinceNow
                    guard interval > 1 else {
                        self.center.removePendingNotificationRequests(withIdentifiers: [self.signingIdentifier])
                        return
                    }

                    let content = UNMutableNotificationContent()
                    content.title = "GainPath"
                    content.body = "GainPath stops opening tomorrow; connect the iPhone to the Mac and reinstall over the app; do not delete it."
                    content.sound = .default

                    let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
                    let request = UNNotificationRequest(identifier: self.signingIdentifier, content: content, trigger: trigger)
                    self.center.removePendingNotificationRequests(withIdentifiers: [self.signingIdentifier])
                    self.center.add(request, withCompletionHandler: nil)
                }
            }
        }
    }

    private static func readProvisionExpirationDate() -> Date? {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let raw = try? Data(contentsOf: url),
              let xmlStart = raw.range(of: Data("<?xml".utf8)),
              let xmlEnd = raw.range(of: Data("</plist>".utf8), in: xmlStart.lowerBound..<raw.endIndex) else {
            return nil
        }
        let plistData = raw.subdata(in: xmlStart.lowerBound..<xmlEnd.upperBound)
        guard let plist = try? PropertyListSerialization.propertyList(from: plistData, options: [], format: nil) as? [String: Any],
              let expiration = plist["ExpirationDate"] as? Date else {
            return nil
        }
        return expiration
    }
}
