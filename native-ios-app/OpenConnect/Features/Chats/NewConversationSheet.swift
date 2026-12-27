import SwiftUI

struct NewConversationSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let initialTab: Int
    let onCreated: (ChannelSummary) -> Void

    @State private var selectedTab: Int
    @State private var searchQuery = ""
    @State private var users: [UserSummary] = []
    @State private var isSearching = false

    @State private var channelName = ""
    @State private var channelDesc = ""
    @State private var channelType: ChannelType = .PUBLIC
    @State private var isCreating = false

    init(initialTab: Int = 0, onCreated: @escaping (ChannelSummary) -> Void) {
        self.initialTab = initialTab
        self.onCreated = onCreated
        _selectedTab = State(initialValue: initialTab)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("Type", selection: $selectedTab) {
                    Text("Direct Message").tag(0)
                    Text("New Channel").tag(1)
                }
                .pickerStyle(.segmented)
                .padding()

                if selectedTab == 0 {
                    List {
                        if isSearching {
                            HStack {
                                Spacer()
                                ProgressView()
                                Spacer()
                            }
                        } else if users.isEmpty {
                            ContentUnavailableView(
                                searchQuery.isEmpty ? "Search Teammates" : "No Users Found",
                                systemImage: "magnifyingglass",
                                description: Text(
                                    searchQuery.isEmpty
                                        ? "Type a name or username to start a direct chat."
                                        : "Try a different username."
                                )
                            )
                            .listRowBackground(Color.clear)
                        } else {
                            ForEach(users) { target in
                                Button {
                                    Haptics.light()
                                    Task {
                                        if let dm = try? await store.startDirectMessage(targetUserId: target.id) {
                                            dismiss()
                                            onCreated(dm)
                                        }
                                    }
                                } label: {
                                    HStack(spacing: 12) {
                                        AvatarView(name: target.displayName, size: 40, online: target.online)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(target.displayName)
                                                .font(.body.weight(.semibold))
                                                .foregroundStyle(.primary)
                                            Text("@\(target.username)")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    .listStyle(.plain)
                    .searchable(text: $searchQuery, prompt: "Search users…")
                    .onChange(of: searchQuery) { _, newValue in
                        Task { await runSearch(newValue) }
                    }
                } else {
                    Form {
                        Section("Channel Details") {
                            TextField("Channel name (e.g. engineering)", text: $channelName)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                            TextField("Description (optional)", text: $channelDesc)
                        }
                        Section("Visibility") {
                            Picker("Visibility", selection: $channelType) {
                                Text("Public").tag(ChannelType.PUBLIC)
                                Text("Private").tag(ChannelType.PRIVATE)
                            }
                            .pickerStyle(.segmented)
                        }
                        Section {
                            Button {
                                Task { await create() }
                            } label: {
                                HStack {
                                    Spacer()
                                    if isCreating {
                                        ProgressView()
                                    } else {
                                        Text("Create Channel").fontWeight(.semibold)
                                    }
                                    Spacer()
                                }
                            }
                            .disabled(channelName.trimmingCharacters(in: .whitespaces).isEmpty || isCreating)
                        }
                    }
                }
            }
            .navigationTitle("New Conversation")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private func runSearch(_ query: String) async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            users = []
            return
        }
        isSearching = true
        defer { isSearching = false }
        if let list = try? await APIClient.shared.searchUsers(query: trimmed) {
            users = list.filter { $0.id != store.user?.id }
        }
    }

    private func create() async {
        let name = channelName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        isCreating = true
        defer { isCreating = false }
        if let created = try? await store.createChannel(
            name: name,
            type: channelType,
            description: channelDesc.trimmingCharacters(in: .whitespacesAndNewlines)
        ) {
            Haptics.success()
            dismiss()
            onCreated(created)
        }
    }
}
