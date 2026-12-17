-- Company time zone used to write interview dates in candidate emails.
ALTER TABLE companies ADD COLUMN timezone text NOT NULL DEFAULT 'Africa/Casablanca';
-- Trigram indexes serve the "contains" searches (ILIKE '%q%') of the recruiter lists.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX applications_name_trgm ON applications USING gin(name gin_trgm_ops);
CREATE INDEX applications_email_trgm ON applications USING gin(email gin_trgm_ops);
CREATE INDEX jobs_title_trgm ON jobs USING gin(title gin_trgm_ops);
-- Foreign keys read on every dossier view.
CREATE INDEX history_application ON history(application_id,created_at,id);
CREATE INDEX interviews_application ON interviews(application_id);
CREATE INDEX documents_owner ON documents(owner_id,created_at);
