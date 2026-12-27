import SwiftUI

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @State private var selectedTab = 0

    var body: some View {
        Group {
            if store.isBootstrapping {
                VStack(spacing: 14) {
                    ProgressView()
                        .controlSize(.large)
                    Text("Open-Connect")
                        .font(.headline)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(.systemBackground))
            } else if store.user == nil {
                AuthView()
            } else {
                ZStack {
                    TabView(selection: $selectedTab) {
                        ConversationListView(mode: .chats)
                            .tabItem {
                                Label("Chats", systemImage: "bubble.left.and.bubble.right.fill")
                            }
                            .badge(store.totalUnreadChats)
                            .tag(0)

                        ConversationListView(mode: .channels)
                            .tabItem {
                                Label("Channels", systemImage: "number")
                            }
                            .badge(store.totalUnreadChannels)
                            .tag(1)

                        SettingsView()
                            .tabItem {
                                Label("Settings", systemImage: "gearshape.fill")
                            }
                            .tag(2)
                    }
                    .onChange(of: store.pendingDeepLinkChannelId) { _, targetId in
                        guard let targetId,
                              let ch = store.channels.first(where: { $0.id == targetId }) else { return }
                        selectedTab = ch.isDirectOrGroup ? 0 : 1
                    }

                    CallOverlayView()
                    GroupCallView()
                    P2PTransferBanner()
                }
            }
        }
        .preferredColorScheme(store.themePreference.colorScheme)
        .task {
            await store.bootstrap()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active && store.user != nil {
                Task {
                    await store.refreshChannels()
                    await store.refreshActiveCalls()
                }
            }
        }
    }
}
