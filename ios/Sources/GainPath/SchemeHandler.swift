import Foundation
import WebKit

/// Serves static files from a local directory over a custom URL scheme (default: `gainpath://app/`).
@MainActor
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    private enum LoadResult: Sendable {
        case ok(data: Data, mimeType: String, url: URL, pathExtension: String)
        case notFound(url: URL)
    }

    private struct ActiveTask {
        let token: UUID
        let task: Task<Void, Never>
    }

    private let rootURL: URL?
    private let scheme: String
    private let host: String
    private var activeTasks: [ObjectIdentifier: ActiveTask] = [:]

    init(
        rootURL: URL? = Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true),
        scheme: String = "gainpath",
        host: String = "app"
    ) {
        self.rootURL = rootURL
        self.scheme = scheme.lowercased()
        self.host = host.lowercased()
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        guard let rootURL else {
            sendNotFound(to: urlSchemeTask, url: url)
            return
        }

        guard let relativePath = resolveRelativePath(for: url) else {
            sendNotFound(to: urlSchemeTask, url: url)
            return
        }

        let rangeHeader = urlSchemeTask.request.value(forHTTPHeaderField: "Range")
        let taskID = ObjectIdentifier(urlSchemeTask)
        let token = UUID()

        let task = Task { @MainActor [weak self] in
            let result = await Self.readFile(
                rootURL: rootURL,
                relativePath: relativePath,
                requestURL: url
            )

            guard let self,
                  !Task.isCancelled,
                  let entry = self.activeTasks[taskID],
                  entry.token == token else {
                return
            }

            self.activeTasks.removeValue(forKey: taskID)

            switch result {
            case let .ok(data, mimeType, responseURL, pathExtension):
                if let rangeHeader {
                    self.sendRange(
                        to: urlSchemeTask,
                        url: responseURL,
                        data: data,
                        mimeType: mimeType,
                        pathExtension: pathExtension,
                        rangeHeader: rangeHeader
                    )
                } else {
                    self.sendOK(
                        to: urlSchemeTask,
                        url: responseURL,
                        data: data,
                        mimeType: mimeType,
                        pathExtension: pathExtension
                    )
                }
            case let .notFound(responseURL):
                self.sendNotFound(to: urlSchemeTask, url: responseURL)
            }
        }

        activeTasks[taskID] = ActiveTask(token: token, task: task)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
        let taskID = ObjectIdentifier(urlSchemeTask)
        if let entry = activeTasks.removeValue(forKey: taskID) {
            entry.task.cancel()
        }
    }

    // MARK: - Path resolution

    private func resolveRelativePath(for url: URL) -> String? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == scheme,
              components.host?.lowercased() == host else {
            return nil
        }

        guard let decoded = components.percentEncodedPath.removingPercentEncoding,
              !decoded.contains("\0") else {
            return nil
        }

        if decoded.isEmpty || decoded == "/" {
            return "index.html"
        }

        let trimmed = String(decoded.drop(while: { $0 == "/" }))
        return trimmed.isEmpty ? "index.html" : trimmed
    }

    // MARK: - Background file loading

    private nonisolated static func readFile(
        rootURL: URL,
        relativePath: String,
        requestURL: URL
    ) async -> LoadResult {
        await Task.detached(priority: .userInitiated) {
            let standardizedRoot = rootURL.standardizedFileURL.resolvingSymlinksInPath()
            let candidate = standardizedRoot
                .appendingPathComponent(relativePath)
                .standardizedFileURL
                .resolvingSymlinksInPath()

            let rootPath = standardizedRoot.path
            let rootPrefix = rootPath.hasSuffix("/") ? rootPath : rootPath + "/"

            guard candidate.path.hasPrefix(rootPrefix) else {
                return .notFound(url: requestURL)
            }

            var isDirectory: ObjCBool = false
            guard FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDirectory),
                  !isDirectory.boolValue,
                  let data = try? Data(contentsOf: candidate) else {
                return .notFound(url: requestURL)
            }

            let ext = candidate.pathExtension.lowercased()
            let mimeType = mimeType(for: ext)
            return .ok(data: data, mimeType: mimeType, url: requestURL, pathExtension: ext)
        }.value
    }

    // MARK: - HTTP responses

    private func baseHeaders(mimeType: String, pathExtension: String) -> [String: String] {
        var headers: [String: String] = [
            "Content-Type": mimeType,
            "Accept-Ranges": "bytes"
        ]
        if pathExtension == "html" || pathExtension == "htm" || pathExtension == "js" || pathExtension == "mjs" || pathExtension == "css" {
            headers["Cache-Control"] = "no-cache"
        }
        return headers
    }

    private func sendOK(
        to task: any WKURLSchemeTask,
        url: URL,
        data: Data,
        mimeType: String,
        pathExtension: String
    ) {
        var headers = baseHeaders(mimeType: mimeType, pathExtension: pathExtension)
        headers["Content-Length"] = String(data.count)

        guard let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            sendNotFound(to: task, url: url)
            return
        }

        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private func sendRange(
        to task: any WKURLSchemeTask,
        url: URL,
        data: Data,
        mimeType: String,
        pathExtension: String,
        rangeHeader: String
    ) {
        guard let byteRange = ByteRange.parse(rangeHeader, totalLength: data.count) else {
            var headers = baseHeaders(mimeType: mimeType, pathExtension: pathExtension)
            headers["Content-Range"] = "bytes */\(data.count)"
            headers["Content-Length"] = "0"
            if let response = HTTPURLResponse(
                url: url,
                statusCode: 416,
                httpVersion: "HTTP/1.1",
                headerFields: headers
            ) {
                task.didReceive(response)
                task.didFinish()
            } else {
                sendNotFound(to: task, url: url)
            }
            return
        }

        let slice = data.subdata(in: byteRange)
        var headers = baseHeaders(mimeType: mimeType, pathExtension: pathExtension)
        headers["Content-Length"] = String(slice.count)
        headers["Content-Range"] = "bytes \(byteRange.lowerBound)-\(byteRange.upperBound - 1)/\(data.count)"

        guard let response = HTTPURLResponse(
            url: url,
            statusCode: 206,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            sendNotFound(to: task, url: url)
            return
        }

        task.didReceive(response)
        task.didReceive(slice)
        task.didFinish()
    }

    private func sendNotFound(to task: any WKURLSchemeTask, url: URL) {
        let body = Data("Not Found".utf8)
        let headers: [String: String] = [
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Length": String(body.count)
        ]

        guard let response = HTTPURLResponse(
            url: url,
            statusCode: 404,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    // MARK: - MIME types

    private nonisolated static func mimeType(for pathExtension: String) -> String {
        switch pathExtension.lowercased() {
        case "html", "htm":
            return "text/html; charset=utf-8"
        case "js", "mjs":
            return "text/javascript; charset=utf-8"
        case "css":
            return "text/css; charset=utf-8"
        case "json":
            return "application/json; charset=utf-8"
        case "webp":
            return "image/webp"
        case "png":
            return "image/png"
        case "jpg", "jpeg":
            return "image/jpeg"
        case "svg":
            return "image/svg+xml; charset=utf-8"
        case "woff2":
            return "font/woff2"
        case "ico":
            return "image/x-icon"
        case "txt":
            return "text/plain; charset=utf-8"
        default:
            return "application/octet-stream"
        }
    }
}
