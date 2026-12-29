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
    private var activeWakeRunners: [ObjectIdentifier: WatchWakeRunner] = [:]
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
        bridgeHandler.registerBodyObserverCallback { [weak self] in
            Task { @MainActor in
                self?.webView?.evaluateJavaScript("window.gpHealthBodySync&&window.gpHealthBodySync('observer');", completionHandler: nil)
            }
        }

        let weakProxy = WeakScriptMessageHandler(delegate: bridgeHandler)
        for name in BridgeHandler.handlerNames {
            contentController.addScriptMessageHandler(weakProxy, contentWorld: .page, name: name)
        }

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController = contentController
        configuration.setURLSchemeHandler(schemeHandler, forURLScheme: "gainpath")
        configuration.allowsInlineMediaPlayback = true
        configuration.preferences.inactiveSchedulingPolicy = .none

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
                self?.webView?.evaluateJavaScript("window.gpHealthBodySync&&window.gpHealthBodySync('active');", completionHandler: nil)
            }
        }

        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: GainPathWebViewController, _) in
            self.pushTextScale()
        }

        WatchLink.shared.registerWakeHandler { [weak self] in
            self?.wakeWebForWatch()
        }
        WatchLink.shared.registerLiveHandler { [weak self] req in
            guard let self else { return nil }
            return await self.handleLiveWatchRequest(req)
        }

        loadInitialPage()
    }

    private func handleLiveWatchRequest(_ req: WatchLink.WatchLiveRequest) async -> Data? {
        guard let webView else { return nil }
        let script: String
        var args: [String: Any] = [:]
        switch req.kind {
        case "days":
            script = """
            if (typeof window.gpWatchDays !== 'function') return JSON.stringify({ok:false,why:'closed'});
            try {
                return JSON.stringify(window.gpWatchDays());
            } catch (e) {
                return JSON.stringify({ok:false,why:'closed'});
            }
            """
        case "startDay":
            guard let dayId = req.dayId, !dayId.isEmpty,
                  let reqId = req.reqId, !reqId.isEmpty else {
                return try? JSONSerialization.data(withJSONObject: ["ok": false, "why": "invalid"])
            }
            script = """
            if (typeof window.gpWatchStartDay !== 'function') return JSON.stringify({ok:false,why:'closed'});
            try {
                return JSON.stringify(window.gpWatchStartDay(dayId, reqId, atMs));
            } catch (e) {
                return JSON.stringify({ok:false,why:'closed'});
            }
            """
            args["dayId"] = dayId
            args["reqId"] = reqId
            if let atMs = req.atMs, atMs.isFinite {
                args["atMs"] = atMs
            } else {
                args["atMs"] = NSNull()
            }
        default:
            return try? JSONSerialization.data(withJSONObject: ["ok": false, "why": "closed"])
        }
        return await WatchLiveJSRunner.run(
            webView: webView,
            script: script,
            arguments: args,
            timeoutNs: 5_000_000_000
        )
    }

    private func wakeWebForWatch() {
        guard let webView else { return }
        let runner = WatchWakeRunner(webView: webView)
        let key = ObjectIdentifier(runner)
        activeWakeRunners[key] = runner
        runner.start { [weak self] in
            self?.activeWakeRunners.removeValue(forKey: key)
        }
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
        label.adjustsFontForContentSizeCategory = true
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

/// Owns a UIBackgroundTaskIdentifier and guarantees it is ended exactly once,
/// regardless of view controller lifecycle or expiration timing.
private final class WatchBackgroundTaskGuard: @unchecked Sendable {
    private let lock = NSLock()
    private var taskID: UIBackgroundTaskIdentifier = .invalid
    private var ended = false

    @MainActor
    func begin(name: String, onExpire: @escaping @Sendable () -> Void) {
        lock.lock()
        guard !ended, taskID == .invalid else {
            lock.unlock()
            return
        }
        lock.unlock()

        let newID = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            onExpire()
            self?.end()
        }

        lock.lock()
        if ended {
            lock.unlock()
            if newID != .invalid {
                UIApplication.shared.endBackgroundTask(newID)
            }
            return
        }
        taskID = newID
        lock.unlock()
    }

    func end() {
        lock.lock()
        guard !ended else {
            lock.unlock()
            return
        }
        ended = true
        let id = taskID
        taskID = .invalid
        lock.unlock()
        if id != .invalid {
            if Thread.isMainThread {
                MainActor.assumeIsolated {
                    UIApplication.shared.endBackgroundTask(id)
                }
            } else {
                Task { @MainActor in
                    UIApplication.shared.endBackgroundTask(id)
                }
            }
        }
    }

    deinit {
        end()
    }
}

@MainActor
private enum WatchLiveJSRunner {
    private final class OnceBox: @unchecked Sendable {
        private let lock = NSLock()
        private var resumed = false
        private let continuation: CheckedContinuation<Data?, Never>

        init(_ continuation: CheckedContinuation<Data?, Never>) {
            self.continuation = continuation
        }

        func resume(_ value: Data?) {
            lock.lock()
            guard !resumed else {
                lock.unlock()
                return
            }
            resumed = true
            lock.unlock()
            continuation.resume(returning: value)
        }
    }

    static func run(
        webView: WKWebView,
        script: String,
        arguments: [String: Any],
        timeoutNs: UInt64
    ) async -> Data? {
        await withCheckedContinuation { continuation in
            let box = OnceBox(continuation)
            let timeoutTask = Task {
                try? await Task.sleep(nanoseconds: timeoutNs)
                box.resume(nil)
            }
            webView.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page) { result in
                timeoutTask.cancel()
                switch result {
                case .success(let value):
                    if let str = value as? String {
                        box.resume(str.data(using: .utf8))
                    } else {
                        box.resume(nil)
                    }
                case .failure:
                    box.resume(nil)
                }
            }
        }
    }
}

@MainActor
private final class WatchWakeRunner {
    private let webView: WKWebView
    private let bgGuard = WatchBackgroundTaskGuard()
    private var finished = false
    private var answered = false
    private var retryTask: Task<Void, Never>?
    private var onFinish: (@MainActor () -> Void)?
    private let maxAttempts = 4
    private let script = """
    if (typeof window.gpWatchWake !== 'function') return false;
    try {
        await window.gpWatchWake();
        return true;
    } catch (e) {
        return false;
    }
    """

    init(webView: WKWebView) {
        self.webView = webView
    }

    func start(onFinish: @escaping @MainActor () -> Void) {
        self.onFinish = onFinish
        bgGuard.begin(name: "GainPathWatchWake") { [weak self] in
            Task { @MainActor in
                self?.finish()
            }
        }
        invoke(attempt: 1)
    }

    private func invoke(attempt: Int) {
        guard !answered, !finished else { return }
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
            Task { @MainActor in
                guard let self, !self.answered, !self.finished else { return }
                switch result {
                case .success(let value):
                    if (value as? Bool) == true {
                        self.answered = true
                        self.retryTask?.cancel()
                        self.retryTask = nil
                        self.finish()
                    } else if attempt >= self.maxAttempts {
                        self.finish()
                    }
                case .failure:
                    if attempt >= self.maxAttempts {
                        self.finish()
                    }
                }
            }
        }
        if attempt < maxAttempts {
            retryTask?.cancel()
            retryTask = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard !Task.isCancelled, let self, !self.answered, !self.finished else { return }
                self.invoke(attempt: attempt + 1)
            }
        }
    }

    private func finish() {
        guard !finished else { return }
        finished = true
        retryTask?.cancel()
        retryTask = nil
        bgGuard.end()
        let cb = onFinish
        onFinish = nil
        cb?()
    }
}
