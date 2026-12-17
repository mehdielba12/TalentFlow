-- CV contents may live in an S3-compatible bucket: the row then keeps the object key
-- and its SHA-256, and content stays NULL. Existing rows are moved by the storage worker.
ALTER TABLE documents ALTER COLUMN content DROP NOT NULL;
ALTER TABLE documents ADD COLUMN storage_key text UNIQUE;
ALTER TABLE documents ADD CONSTRAINT documents_content_location CHECK (content IS NOT NULL OR storage_key IS NOT NULL);
CREATE INDEX documents_in_database ON documents(created_at) WHERE storage_key IS NULL;
-- Objects to remove from the bucket, written in the same transaction as the deletion so
-- that no CV survives its database row; the worker retries until the bucket confirms.
CREATE TABLE storage_garbage (
 key text PRIMARY KEY,
 attempts integer NOT NULL DEFAULT 0,
 next_attempt timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now()
);
