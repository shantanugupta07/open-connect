import SwiftUI

@main
struct OpenConnectApp: App {
    @State private var store = AppStore()
    @State private var callStore = CallStore()
    @State private var p2pStore = P2PStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .environment(callStore)
                .environment(p2pStore)
                .onAppear {
                    callStore.sendWs = { [weak store] payload in
                        store?.sendRawWs(payload)
                    }
                    callStore.currentUserId = { [weak store] in
                        store?.user?.id
                    }
                    p2pStore.sendWs = { [weak store] payload in
                        store?.sendRawWs(payload)
                    }
                    store.onUnhandledWsEvent = { [weak callStore, weak p2pStore] json in
                        if let type = json["type"] as? String, type.hasPrefix("p2p.") {
                            p2pStore?.handleWsEvent(json)
                        } else {
                            callStore?.handleWsEvent(json)
                        }
                    }
                    store.onDidLogout = { [weak callStore, weak p2pStore] in
                        callStore?.resetAll()
                        p2pStore?.resetAll()
                    }
                }
        }
    }
}
