-- Per-user DM archiving and clearing/hiding (v3)

ALTER TABLE channel_members
    ADD COLUMN archived_at       TIMESTAMPTZ,
    ADD COLUMN cleared_before_id UUID,
    ADD COLUMN hidden            BOOLEAN NOT NULL DEFAULT FALSE;
