import SwiftUI

/// A sideways swipe that begins on a button must never press it (Log, Skip, a rating).
@MainActor
enum SwipeGuard {
    fileprivate static var last: TimeInterval = -10

    static func press(_ action: () -> Void) {
        guard ProcessInfo.processInfo.systemUptime - last > 0.35 else { return }
        action()
    }
}

/// Presses on a tap only. The system's button keeps the whole touch, so a page swipe that starts on it
/// would neither turn the page nor be harmless: it would press.
struct TapStyle: PrimitiveButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .onTapGesture {
                if isEnabled { configuration.trigger() }
            }
    }
}

/// The workout in the middle, the same controls one swipe to either side.
/// Not a paged TabView: that insets its pages, and the screens here run to the edge of the display.
struct SidePager<Main: View, Side: View>: View {
    /// -1 and 1 are the controls, 0 is the workout.
    @Binding var page: Int
    @ViewBuilder let main: Main
    @ViewBuilder let side: Side

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Resets by itself when the system cancels the touch, so a page can never stick halfway.
    @GestureState(resetTransaction: Transaction(animation: .snappy(duration: 0.25))) private var drag: CGFloat = 0

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let shift = -CGFloat(page) * width + drag
            ZStack {
                main
                    .allowsHitTesting(page == 0)
                    .offset(x: shift)
                    .accessibilityHidden(page != 0)
                if shift != 0 {
                    side
                        .allowsHitTesting(page != 0)
                        .offset(x: shift + (shift < 0 ? width : -width))
                }
            }
            .frame(width: width, height: geo.size.height)
            .contentShape(Rectangle())
            .simultaneousGesture(
                DragGesture(minimumDistance: 10)
                    .updating($drag) { value, state, _ in
                        let dx = value.translation.width, dy = value.translation.height
                        guard state != 0 || abs(dx) > abs(dy) * 1.4 else { return }
                        state = clamp(dx, width)
                    }
                    .onChanged { value in
                        if abs(value.translation.width) > abs(value.translation.height) * 1.4 {
                            SwipeGuard.last = ProcessInfo.processInfo.systemUptime
                        }
                    }
                    .onEnded { value in
                        let dx = value.translation.width, dy = value.translation.height
                        guard abs(dx) > abs(dy) * 1.4 else { return }
                        let far = abs(value.predictedEndTranslation.width) > width * 0.4
                        guard far else { return }
                        go(to: page + (dx < 0 ? 1 : -1))
                    }
            )
        }
        .accessibilityAction(named: Text(NSLocalizedString("workout_controls", comment: ""))) {
            go(to: page == 0 ? -1 : 0)
        }
    }

    /// From the controls only the way back to the workout is open.
    private func clamp(_ dx: CGFloat, _ width: CGFloat) -> CGFloat {
        switch page {
        case 0: return max(-width, min(width, dx))
        case 1: return max(0, min(width, dx))
        default: return max(-width, min(0, dx))
        }
    }

    private func go(to next: Int) {
        let target = max(-1, min(1, next))
        // Two pages are never skipped: leaving the controls always lands on the workout.
        let final = page != 0 && target != 0 ? page : target
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { page = final }
    }
}
