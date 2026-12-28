import Foundation
import UIKit

/// Single FIFO queue for presenting JS alerts, confirms, prompts, and share sheets.
/// Waits for active presentation/dismissal transitions (up to 3 s), verifies that
/// presentation succeeded, and completes with the safe default if a sheet disappears
/// without an action or if the web content process terminates.
@MainActor
final class PresentationCoordinator {
    struct Entry {
        let isShare: Bool
        let present: (UIViewController, @escaping @MainActor () -> Void) -> UIViewController?
        let cancel: @MainActor () -> Void
    }

    private weak var root: UIViewController?
    private var queue: [Entry] = []
    private var isBusy = false
    private var activeIsShare = false
    private weak var activeViewController: UIViewController?
    private var activeFinish: (@MainActor () -> Void)?
    private var watchTask: Task<Void, Never>?
    private var waitTask: Task<Void, Never>?

    init(root: UIViewController) {
        self.root = root
    }

    var hasActiveOrQueuedShare: Bool {
        activeIsShare || queue.contains(where: { $0.isShare })
    }

    func enqueue(
        isShare: Bool = false,
        present: @escaping (UIViewController, @escaping @MainActor () -> Void) -> UIViewController?,
        cancel: @escaping @MainActor () -> Void
    ) {
        queue.append(Entry(isShare: isShare, present: present, cancel: cancel))
        drain()
    }

    /// Completes/drops all pending callbacks safely and clears the queue.
    func cancelAll() {
        waitTask?.cancel()
        waitTask = nil
        watchTask?.cancel()
        watchTask = nil

        let pending = queue
        queue.removeAll()

        let finishCurrent = activeFinish
        activeFinish = nil
        activeViewController = nil
        activeIsShare = false
        isBusy = false

        finishCurrent?()
        for entry in pending {
            entry.cancel()
        }
    }

    private func drain() {
        guard !isBusy, !queue.isEmpty else { return }
        let entry = queue.removeFirst()
        isBusy = true
        activeIsShare = entry.isShare

        waitTask = Task { @MainActor [weak self] in
            guard let self else {
                entry.cancel()
                return
            }

            guard let target = await self.waitForStablePresenter(maxWaitSeconds: 3.0) else {
                self.finishActive()
                entry.cancel()
                return
            }

            guard !Task.isCancelled else {
                self.finishActive()
                entry.cancel()
                return
            }

            var completed = false
            let completeOnce: @MainActor () -> Void = { [weak self] in
                guard !completed else { return }
                completed = true
                self?.finishActive()
            }

            guard let presented = entry.present(target, completeOnce) else {
                completeOnce()
                return
            }

            self.activeViewController = presented
            self.activeFinish = {
                if !completed {
                    completed = true
                    entry.cancel()
                }
            }

            // Verify that presentation actually took hold and watch for silent dismissal.
            self.startPresentationWatch(for: presented, target: target, cancelIfGone: {
                if !completed {
                    completed = true
                    entry.cancel()
                    self.finishActive()
                }
            })
        }
    }

    private func finishActive() {
        waitTask?.cancel()
        waitTask = nil
        watchTask?.cancel()
        watchTask = nil
        activeViewController = nil
        activeFinish = nil
        activeIsShare = false
        isBusy = false
        drain()
    }

    private func waitForStablePresenter(maxWaitSeconds: TimeInterval) async -> UIViewController? {
        let deadline = Date().addingTimeInterval(maxWaitSeconds)
        while !Task.isCancelled {
            guard let root, root.viewIfLoaded?.window != nil else {
                if Date() >= deadline { return nil }
                try? await Task.sleep(for: .milliseconds(100))
                continue
            }

            if let coordinator = root.transitionCoordinator {
                let remaining = deadline.timeIntervalSinceNow
                if remaining <= 0 { return nil }
                await waitForTransition(coordinator, timeout: remaining)
                if Date() >= deadline || Task.isCancelled { return nil }
                continue
            }

            var current = root
            var transitioning = current.isBeingPresented || current.isBeingDismissed
            while let next = current.presentedViewController {
                if next.isBeingPresented || next.isBeingDismissed || next.transitionCoordinator != nil {
                    transitioning = true
                    break
                }
                current = next
            }

            // Only present when no modal/alert/share sheet is already open or transitioning.
            if !transitioning && current === root && root.presentedViewController == nil {
                return current
            }

            if Date() >= deadline {
                return nil
            }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return nil
    }

    private func waitForTransition(_ coordinator: UIViewControllerTransitionCoordinator, timeout: TimeInterval) async {
        let holder = OnceResumeHolder()
        await withTaskCancellationHandler {
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                holder.set(cont)
                let timer = Task { @MainActor in
                    try? await Task.sleep(for: .seconds(max(0, timeout)))
                    holder.resumeOnce()
                }
                holder.setTimer(timer)
                let queued = coordinator.animate(alongsideTransition: nil) { _ in
                    Task { @MainActor in
                        holder.resumeOnce()
                    }
                }
                if !queued {
                    // UIKit declined to queue the alongside completion; fall back to the deadline timer.
                    return
                }
            }
        } onCancel: {
            Task { @MainActor in
                holder.resumeOnce()
            }
        }
    }

    private func startPresentationWatch(
        for vc: UIViewController,
        target: UIViewController,
        cancelIfGone: @escaping @MainActor () -> Void
    ) {
        watchTask?.cancel()
        watchTask = Task { @MainActor [weak self, weak vc, weak target] in
            // Short delay so UIKit can attach `presentingViewController` / `isBeingPresented`.
            try? await Task.sleep(for: .milliseconds(80))
            guard !Task.isCancelled else { return }

            guard let vc, let target else {
                cancelIfGone()
                return
            }

            let didPresent = vc.presentingViewController != nil || target.presentedViewController === vc || vc.isBeingPresented
            if !didPresent {
                cancelIfGone()
                return
            }

            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
                guard let self, self.activeViewController != nil else { return }
                let stillPresent = vc.presentingViewController != nil || target.presentedViewController === vc || vc.isBeingPresented
                if !stillPresent {
                    cancelIfGone()
                    return
                }
            }
        }
    }
}

@MainActor
private final class OnceResumeHolder {
    private var continuation: CheckedContinuation<Void, Never>?
    private var timer: Task<Void, Never>?
    private var resumed = false

    func set(_ cont: CheckedContinuation<Void, Never>) {
        if resumed {
            cont.resume()
        } else {
            continuation = cont
        }
    }

    func setTimer(_ task: Task<Void, Never>) {
        if resumed {
            task.cancel()
        } else {
            timer = task
        }
    }

    func resumeOnce() {
        guard !resumed else { return }
        resumed = true
        timer?.cancel()
        timer = nil
        let cont = continuation
        continuation = nil
        cont?.resume()
    }
}
