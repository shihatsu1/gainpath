import SwiftUI
import UIKit

private let appBackgroundColor = Color(
    red: 12.0 / 255.0,
    green: 21.0 / 255.0,
    blue: 18.0 / 255.0
)

@main
struct GainPathApp: App {
    init() {
        NotificationManager.shared.configure()
        NotificationManager.shared.refreshSigningExpiryReminder()
        WatchLink.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            GainPathViewControllerRepresentable()
                .background(appBackgroundColor)
                .ignoresSafeArea()
                .preferredColorScheme(.dark)
        }
    }
}

private struct GainPathViewControllerRepresentable: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> GainPathWebViewController {
        GainPathWebViewController()
    }

    func updateUIViewController(_ uiViewController: GainPathWebViewController, context: Context) {}
}
