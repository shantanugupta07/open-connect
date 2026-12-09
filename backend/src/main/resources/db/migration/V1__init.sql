-- Open-Connect v1 initial schema (PostgreSQL 18 - uses native uuidv7())

CREATE TABLE users (
    id            UUID PRIMARY KEY DEFAULT uuidv7(),
    username      VARCHAR(50)  NOT NULL,
    email         VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    display_name  VARCHAR(100) NOT NULL,
    avatar_key    VARCHAR(512),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_users_username_lower ON users (LOWER(username));
CREATE UNIQUE INDEX uq_users_email_lower    ON users (LOWER(email));

CREATE TABLE refresh_tokens (
    id          UUID PRIMARY KEY DEFAULT uuidv7(),
    user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  VARCHAR(64)  NOT NULL UNIQUE,
    device_info VARCHAR(255),
    expires_at  TIMESTAMPTZ  NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_expires ON refresh_tokens (expires_at) WHERE revoked_at IS NULL;

CREATE TABLE channels (
    id          UUID PRIMARY KEY DEFAULT uuidv7(),
    type        VARCHAR(16)  NOT NULL CHECK (type IN ('DM', 'GROUP', 'PUBLIC', 'PRIVATE')),
    name        VARCHAR(100),
    description VARCHAR(500),
    dm_pair_key VARCHAR(80)  UNIQUE,
    created_by  UUID         NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_channels_type ON channels (type);

CREATE TABLE channel_members (
    channel_id           UUID        NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id              UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role                 VARCHAR(16) NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER')),
    last_read_message_id UUID,
    joined_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX idx_channel_members_user_id ON channel_members (user_id);

CREATE TABLE messages (
    id             UUID PRIMARY KEY DEFAULT uuidv7(),
    channel_id     UUID        NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    sender_id      UUID        NOT NULL REFERENCES users(id),
    client_msg_id  UUID        NOT NULL,
    thread_root_id UUID        REFERENCES messages(id) ON DELETE SET NULL,
    body           TEXT,
    search_vector  TSVECTOR    GENERATED ALWAYS AS (to_tsvector('english', coalesce(body, ''))) STORED,
    edited_at      TIMESTAMPTZ,
    deleted_at     TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_messages_sender_client_msg UNIQUE (sender_id, client_msg_id)
);

CREATE INDEX idx_messages_channel_id_desc ON messages (channel_id, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_messages_thread_root     ON messages (thread_root_id, id ASC) WHERE thread_root_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX idx_messages_search_vector   ON messages USING GIN (search_vector);

CREATE TABLE attachments (
    id          UUID PRIMARY KEY DEFAULT uuidv7(),
    message_id  UUID         REFERENCES messages(id) ON DELETE CASCADE,
    uploader_id UUID         NOT NULL REFERENCES users(id),
    storage_key VARCHAR(512) NOT NULL UNIQUE,
    filename    VARCHAR(255) NOT NULL,
    mime_type   VARCHAR(128) NOT NULL,
    size_bytes  INTEGER      NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
    sha256      VARCHAR(64)  NOT NULL,
    status      VARCHAR(16)  NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'READY', 'ATTACHED')),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_attachments_message_id ON attachments (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX idx_attachments_cleanup    ON attachments (status, created_at) WHERE status IN ('PENDING', 'READY');
