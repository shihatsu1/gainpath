import SwiftUI

private struct StageTopKey: EnvironmentKey {
    static let defaultValue: CGFloat = 28
}

extension EnvironmentValues {
    /// Height of the clock's line. Screens start right below it and own everything else, edge to edge.
    var stageTop: CGFloat {
        get { self[StageTopKey.self] }
        set { self[StageTopKey.self] = newValue }
    }
}

/// The whole display without a navigation bar, whose empty band would cost a third of the height.
struct Stage<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        GeometryReader { geo in
            let top = max(24, geo.safeAreaInsets.top)
            ZStack {
                GPTheme.background
                content.padding(.top, top)
            }
            .environment(\.stageTop, top)
            .ignoresSafeArea()
        }
    }
}

private struct CornerModifier<Corner: View>: ViewModifier {
    @ViewBuilder let corner: Corner
    @Environment(\.stageTop) private var top

    func body(content: Content) -> some View {
        content.overlay(alignment: .topLeading) {
            corner
                .padding(.leading, 16)
                .padding(.top, 4)
                .frame(height: top)
                .offset(y: -top)
        }
    }
}

extension View {
    /// Small items on the clock's line, at its left.
    func corner<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        modifier(CornerModifier(corner: content))
    }
}
