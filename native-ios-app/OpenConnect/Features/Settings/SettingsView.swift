import SwiftUI

struct SettingsView: View {
    @Environment(AppStore.self) private var store

    @State private var serverURL = APIClient.shared.serverURL
    @State private var savedBanner = false
    @State private var notifEnabled = NotificationManager.shared.isEnabled
    @State private var confirmLogout = false

    var body: some View {
        @Bindable var bindableStore = store

        NavigationStack {
            Form {
                if let user = store.user {
                    Section {
                        HStack(spacing: 14) {
                            AvatarView(name: user.displayName, size: 58, online: true)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(user.displayName)
                                    .font(.headline)
                                Text("@\(user.username)")
                                    .font(.subheadline)
                                    .foregroundStyle(.indigo)
                                Text(user.email)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }

                Section("Appearance") {
                    Picker("Theme", selection: $bindableStore.themePreference) {
                        ForEach(AppThemePreference.allCases) { pref in
                            Text(pref.label).tag(pref)
                        }
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: store.themePreference) { _, _ in
                        Haptics.selection()
                    }
                }

                Section("Notifications") {
                    Toggle("Message & Call Alerts", isOn: $notifEnabled)
                        .onChange(of: notifEnabled) { _, newValue in
                            Haptics.light()
                            NotificationManager.shared.isEnabled = newValue
                            if newValue {
                                Task {
                                    _ = await NotificationManager.shared.requestAuthorization()
                                }
                            }
                        }

                    if notifEnabled {
                        Button("Send Test Notification") {
                            Haptics.light()
                            NotificationManager.shared.showMessageNotification(
                                title: "Open-Connect",
                                subtitle: "Native iOS Alert",
                                body: "Notifications are enabled and working!",
                                channelId: nil
                            )
                        }
                    }
                }

                Section("Server Connection") {
                    HStack {
                        Label("Realtime Status", systemImage: "wifi")
                        Spacer()
                        HStack(spacing: 6) {
                            Circle()
                                .fill(store.wsStatus == .connected ? Color.green : Color.orange)
                                .frame(width: 8, height: 8)
                            Text(store.wsStatus.rawValue.capitalized)
                                .foregroundStyle(.secondary)
                        }
                    }

                    TextField("http://192.168.x.x:8120", text: $serverURL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)

                    Button {
                        APIClient.shared.serverURL = serverURL
                        Haptics.success()
                        savedBanner = true
                        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                            savedBanner = false
                        }
                    } label: {
                        Text(savedBanner ? "Saved ✓" : "Update Server URL")
                            .fontWeight(.medium)
                    }
                }

                Section {
                    Button(role: .destructive) {
                        Haptics.medium()
                        confirmLogout = true
                    } label: {
                        HStack {
                            Spacer()
                            Label("Sign Out", systemImage: "rectangle.portrait.and.arrow.right")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                    }
                }
            }
            .navigationTitle("Settings")
            .alert("Sign Out", isPresented: $confirmLogout) {
                Button("Cancel", role: .cancel) {}
                Button("Sign Out", role: .destructive) {
                    Task { await store.logout() }
                }
            } message: {
                Text("Are you sure you want to sign out of Open-Connect?")
            }
        }
    }
}
