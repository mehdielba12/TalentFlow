-- Durable cleanup survives deletion of dossiers, interviews and OAuth connections.
-- Tokens stay encrypted with the existing per-user/provider protector.
CREATE TABLE calendar_deletions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies,
 user_id uuid NOT NULL REFERENCES users, provider text NOT NULL CHECK(provider IN ('Google','Microsoft')),
 event_id text NOT NULL, refresh_token text,
 attempts integer NOT NULL DEFAULT 0, next_attempt timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), done_at timestamptz, last_error text,
 UNIQUE(user_id,provider,event_id)
);
CREATE INDEX calendar_deletions_pending ON calendar_deletions(next_attempt) WHERE done_at IS NULL;
ALTER TABLE documents ADD COLUMN size_bytes integer NOT NULL DEFAULT 5242880 CHECK(size_bytes BETWEEN 1 AND 5242880);
UPDATE documents SET size_bytes=octet_length(content) WHERE content IS NOT NULL AND octet_length(content)>0;
-- Older external objects have no recorded size: account conservatively for the maximum.
CREATE TABLE document_upload_limits (
 user_id uuid PRIMARY KEY REFERENCES users, window_start timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 1
);
