import UIKit
import WebKit

private let appBackgroundUIColor = UIColor(
    red: 12.0 / 255.0,
    green: 21.0 / 255.0,
    blue: 18.0 / 255.0,
    alpha: 1.0
)

private let appAccentUIColor = UIColor(
    red: 198.0 / 255.0,
    green: 242.0 / 255.0,
    blue: 78.0 / 255.0,
    alpha: 1.0
)

private let initialAppURL = URL(string: "gainpath://app/index.html")!

@MainActor
final class GainPathWebViewController: UIViewController {
    private let schemeHandler = SchemeHandler()
    private var presentationCoordinator: PresentationCoordinator!
    private var webView: WKWebView!
    private var bridgeHandler: BridgeHandler!
    private var webDelegates: WebViewDelegates!
    private var errorOverlay: UIView?
    private var userContentController: WKUserContentController?
    nonisolated(unsafe) private var keyboardObserver: NSObjectProtocol?
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?

    override var preferredStatusBarStyle: UIStatusBarStyle {
        .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = appBackgroundUIColor

        presentationCoordinator = PresentationCoordinator(root: self)

        let contentController = WKUserContentController()
        self.userContentController = contentController

        if let startScript = Self.loadUserScript(named: "bridge-start", injectionTime: .atDocumentStart) {
            contentController.addUserScript(startScript)
        }
        if let endScript = Self.loadUserScript(named: "bridge-end", injectionTime: .atDocumentEnd) {
            contentController.addUserScript(endScript)
        }

        bridgeHandler = BridgeHandler(
            presenter: self,
            presentationCoordinator: presentationCoordinator
        )
        bridgeHandler.retryPendingEraseOnLaunch()
        bridgeHandler.flushHealthQueue()

        let weakProxy = WeakScriptMessageHandler(delegate: bridgeHandler)
        for name in BridgeHandler.handlerNames {
            contentController.addScriptMessageHandler(weakProxy, contentWorld: .page, name: name)
        }

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController = contentController
        configuration.setURLSchemeHandler(schemeHandler, forURLScheme: "gainpath")
        configuration.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        let isPersonalBuild = (Bundle.main.object(forInfoDictionaryKey: "GPPersonalBuild") as? Bool) == true
        webView.isInspectable = isPersonalBuild
        webView.isOpaque = true
        webView.backgroundColor = appBackgroundUIColor
        webView.scrollView.backgroundColor = appBackgroundUIColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false

        webDelegates = WebViewDelegates(
            presentationCoordinator: presentationCoordinator,
            onInitialLoadSucceeded: { [weak self] in
                self?.hideErrorOverlay()
                self?.pushTextScale()
            },
            onInitialLoadFailed: { [weak self] _ in
                self?.showErrorOverlay()
            }
        )
        webView.uiDelegate = webDelegates
        webView.navigationDelegate = webDelegates

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        // Reset scroll offset after keyboard closes so the page never stays shifted.
        keyboardObserver = NotificationCenter.default.addObserver(
            forName: UIResponder.keyboardDidHideNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self, let webView = self.webView else { return }
                if webView.scrollView.contentOffset != .zero {
                    webView.scrollView.setContentOffset(.zero, animated: false)
                }
            }
        }

        activeObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.bridgeHandler?.flushHealthQueue()
            }
        }

        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: GainPathWebViewController, _) in
            self.pushTextScale()
        }

        loadInitialPage()
    }

    private func pushTextScale() {
        guard let webView else { return }
        let scaled = UIFontMetrics(forTextStyle: .body).scaledValue(for: 100.0, compatibleWith: traitCollection)
        let pct = max(100, min(200, Int(scaled.rounded())))
        webView.evaluateJavaScript("window.__gpSetTextScale&&window.__gpSetTextScale(\(pct));", completionHandler: nil)
    }

    deinit {
        if let observer = keyboardObserver {
            NotificationCenter.default.removeObserver(observer)
        }
        if let observer = activeObserver {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    private func loadInitialPage() {
        hideErrorOverlay()
        webDelegates.resetInitialLoadFlag()
        webView.load(URLRequest(url: initialAppURL))
    }

    private static func loadUserScript(named name: String, injectionTime: WKUserScriptInjectionTime) -> WKUserScript? {
        let bundle = Bundle.main
        let url = bundle.url(forResource: name, withExtension: "js")
            ?? bundle.url(forResource: name, withExtension: "js", subdirectory: "www")
        guard let url, let source = try? String(contentsOf: url, encoding: .utf8) else {
            return nil
        }
        return WKUserScript(
            source: source,
            injectionTime: injectionTime,
            forMainFrameOnly: true,
            in: .page
        )
    }

    // MARK: - Initial load error overlay

    private func showErrorOverlay() {
        if let existing = errorOverlay {
            existing.isHidden = false
            return
        }

        let overlay = UIView()
        overlay.translatesAutoresizingMaskIntoConstraints = false
        overlay.backgroundColor = appBackgroundUIColor

        let stack = UIStackView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center

        let label = UILabel()
        label.text = "GainPath could not load. Please try again."
        label.textColor = .white
        label.font = .preferredFont(forTextStyle: .body)
        label.textAlignment = .center
        label.numberOfLines = 0

        var retryConfig = UIButton.Configuration.filled()
        retryConfig.title = "Retry"
        retryConfig.baseBackgroundColor = appAccentUIColor
        retryConfig.baseForegroundColor = appBackgroundUIColor
        retryConfig.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 28, bottom: 12, trailing: 28)
        retryConfig.cornerStyle = .medium
        retryConfig.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var out = incoming
            out.font = .preferredFont(forTextStyle: .headline)
            return out
        }
        let retry = UIButton(configuration: retryConfig)
        retry.addTarget(self, action: #selector(retryTapped), for: .touchUpInside)

        stack.addArrangedSubview(label)
        stack.addArrangedSubview(retry)
        overlay.addSubview(stack)
        view.addSubview(overlay)

        NSLayoutConstraint.activate([
            overlay.topAnchor.constraint(equalTo: view.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            overlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: overlay.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: overlay.trailingAnchor, constant: -32)
        ])

        errorOverlay = overlay
    }

    private func hideErrorOverlay() {
        errorOverlay?.isHidden = true
    }

    @objc private func retryTapped() {
        loadInitialPage()
    }
}
