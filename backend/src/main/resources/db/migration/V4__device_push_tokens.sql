-- Device push notification tokens for mobile (FCM / APNs)

CREATE TABLE device_push_tokens (
    id          UUID PRIMARY KEY DEFAULT uuidv7(),
    user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform    VARCHAR(16)  NOT NULL CHECK (platform IN ('IOS', 'ANDROID')),
    token_type  VARCHAR(16)  NOT NULL CHECK (token_type IN ('FCM', 'APNS', 'APNS_VOIP')),
    token       VARCHAR(512) NOT NULL UNIQUE,
    device_info VARCHAR(255),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_device_push_tokens_user_id ON device_push_tokens (user_id);
