import Foundation
import UIKit
import WebKit

/// Handles JS alerts/confirms/prompts (queued via `PresentationCoordinator`, completion called once),
/// popup links, navigation locking, process termination, and initial load failure.
@MainActor
final class WebViewDelegates: NSObject, WKUIDelegate, WKNavigationDelegate {
    private let presentationCoordinator: PresentationCoordinator
    private let onInitialLoadFailed: (Error) -> Void
    private let onInitialLoadSucceeded: () -> Void
    private var initialLoadCompleted = false

    init(
        presentationCoordinator: PresentationCoordinator,
        onInitialLoadSucceeded: @escaping () -> Void,
        onInitialLoadFailed: @escaping (Error) -> Void
    ) {
        self.presentationCoordinator = presentationCoordinator
        self.onInitialLoadSucceeded = onInitialLoadSucceeded
        self.onInitialLoadFailed = onInitialLoadFailed
        super.init()
    }

    func resetInitialLoadFlag() {
        initialLoadCompleted = false
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable () -> Void
    ) {
        let state = OnceCompletion {
            completionHandler()
        }
        presentationCoordinator.enqueue(
            present: { target, finishQueue in
                let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                    Task { @MainActor in
                        state.call()
                        finishQueue()
                    }
                })
                target.present(alert, animated: true)
                return alert
            },
            cancel: {
                state.call()
            }
        )
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (Bool) -> Void
    ) {
        let state = OnceValueCompletion<Bool> { value in
            completionHandler(value)
        }
        presentationCoordinator.enqueue(
            present: { target, finishQueue in
                let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                    Task { @MainActor in
                        state.call(false)
                        finishQueue()
                    }
                })
                alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                    Task { @MainActor in
                        state.call(true)
                        finishQueue()
                    }
                })
                target.present(alert, animated: true)
                return alert
            },
            cancel: {
                state.call(false)
            }
        )
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (String?) -> Void
    ) {
        let state = OnceValueCompletion<String?> { value in
            completionHandler(value)
        }
        presentationCoordinator.enqueue(
            present: { target, finishQueue in
                let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
                alert.addTextField { textField in
                    textField.text = defaultText
                }
                alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                    Task { @MainActor in
                        state.call(nil)
                        finishQueue()
                    }
                })
                alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                    let text = alert.textFields?.first?.text
                    Task { @MainActor in
                        state.call(text)
                        finishQueue()
                    }
                })
                target.present(alert, animated: true)
                return alert
            },
            cancel: {
                state.call(nil)
            }
        )
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        let scheme = url.scheme?.lowercased() ?? ""
        let host = url.host?.lowercased() ?? ""

        if scheme == "gainpath" && host == "app" {
            if url.path == "/privacy.html",
               let publicPrivacy = URL(string: "https://shihatsu1.github.io/gainpath/privacy.html") {
                UIApplication.shared.open(publicPrivacy)
            }
            return nil
        }

        if scheme == "http" || scheme == "https" || scheme == "mailto" {
            UIApplication.shared.open(url)
        }
        return nil
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        let scheme = url.scheme?.lowercased() ?? ""
        let host = url.host?.lowercased() ?? ""

        // Refuse subframe navigation to anything except bundled privacy.html (or about:blank).
        if let targetFrame = navigationAction.targetFrame, !targetFrame.isMainFrame {
            if scheme == "about" && url.absoluteString.lowercased() == "about:blank" {
                decisionHandler(.allow)
                return
            }
            if scheme == "gainpath" && host == "app" && url.path == "/privacy.html" {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
            return
        }

        if scheme == "gainpath" && host == "app" {
            decisionHandler(.allow)
            return
        }

        if scheme == "shortcuts" || scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        initialLoadCompleted = true
        onInitialLoadSucceeded()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if !initialLoadCompleted {
            onInitialLoadFailed(error)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !initialLoadCompleted {
            onInitialLoadFailed(error)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        presentationCoordinator.cancelAll()
        webView.reload()
    }
}

@MainActor
private final class OnceCompletion {
    private var called = false
    private let handler: @MainActor () -> Void

    init(_ handler: @escaping @MainActor () -> Void) {
        self.handler = handler
    }

    func call() {
        guard !called else { return }
        called = true
        handler()
    }
}

@MainActor
private final class OnceValueCompletion<T> {
    private var called = false
    private let handler: @MainActor (T) -> Void

    init(_ handler: @escaping @MainActor (T) -> Void) {
        self.handler = handler
    }

    func call(_ value: T) {
        guard !called else { return }
        called = true
        handler(value)
    }
}
