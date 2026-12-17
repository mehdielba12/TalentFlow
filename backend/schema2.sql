ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('Manager','Recruiter','Viewer','Candidate'));
ALTER TABLE users ADD CONSTRAINT users_company_role CHECK((role='Candidate' AND company_id IS NULL) OR (role<>'Candidate' AND company_id IS NOT NULL));
ALTER TABLE users ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN email_verified boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 1;
CREATE TABLE documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL REFERENCES users,
 filename text NOT NULL,content bytea NOT NULL,sha256 text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),CHECK(octet_length(content)<=5242880)
);
ALTER TABLE applications ADD COLUMN candidate_id uuid REFERENCES users;
ALTER TABLE applications ADD COLUMN cv_id uuid REFERENCES documents;
CREATE INDEX applications_candidate ON applications(candidate_id,created_at);
ALTER TABLE interviews ADD COLUMN cancelled boolean NOT NULL DEFAULT false;
ALTER TABLE interviews ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE interviews ADD COLUMN feedback text NOT NULL DEFAULT '';
ALTER TABLE interviews ADD COLUMN outcome text NOT NULL DEFAULT 'Pending' CHECK(outcome IN ('Pending','Positive','Negative','Neutral'));
ALTER TABLE interviews DROP CONSTRAINT interviews_interviewer_id_tstzrange_excl;
ALTER TABLE interviews ADD CONSTRAINT interviews_no_overlap EXCLUDE USING gist(interviewer_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE(NOT cancelled);
CREATE TABLE identity_tokens (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),token_hash text NOT NULL UNIQUE,
 purpose text NOT NULL CHECK(purpose IN ('Verify','Reset','Invite')),user_id uuid REFERENCES users,
 company_id uuid REFERENCES companies,email text NOT NULL,name text NOT NULL DEFAULT '',role text,
 expires_at timestamptz NOT NULL,used_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mail_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid REFERENCES companies,
 recipient text NOT NULL,subject text NOT NULL,body text NOT NULL,
 attempts integer NOT NULL DEFAULT 0,next_attempt timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz,last_error text,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mail_pending ON mail_outbox(next_attempt) WHERE sent_at IS NULL;
CREATE TABLE account_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,company_id uuid NOT NULL REFERENCES companies,
 actor_id uuid NOT NULL REFERENCES users,action text NOT NULL,target_email text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
