CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE IF NOT EXISTS companies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug text NOT NULL UNIQUE,name text NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL REFERENCES companies,
 email text NOT NULL UNIQUE,name text NOT NULL,role text NOT NULL CHECK(role IN ('Manager','Recruiter','Viewer')),
 password_hash text NOT NULL,UNIQUE(id,company_id)
);
CREATE TABLE IF NOT EXISTS jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL REFERENCES companies,
 title text NOT NULL,location text NOT NULL,description text NOT NULL,
 state text NOT NULL CHECK(state IN ('Draft','Published','Closed')),version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(id,company_id)
);
CREATE TABLE IF NOT EXISTS applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL REFERENCES companies,
 job_id uuid NOT NULL,name text NOT NULL,email text NOT NULL,message text NOT NULL,
 status text NOT NULL DEFAULT 'Received' CHECK(status IN ('Received','Shortlisted','Interview','Offered','Hired','Rejected')),
 version integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(job_id,company_id) REFERENCES jobs(id,company_id),UNIQUE(job_id,email),UNIQUE(id,company_id)
);
CREATE TABLE IF NOT EXISTS history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,application_id uuid NOT NULL REFERENCES applications,
 actor text NOT NULL,old_status text,new_status text NOT NULL,note text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS interviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL REFERENCES companies,
 application_id uuid NOT NULL,interviewer_id uuid NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 location text NOT NULL,CHECK(ends_at>starts_at),
 FOREIGN KEY(application_id,company_id) REFERENCES applications(id,company_id),
 FOREIGN KEY(interviewer_id,company_id) REFERENCES users(id,company_id),
 EXCLUDE USING gist(interviewer_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&)
);
CREATE INDEX IF NOT EXISTS applications_company ON applications(company_id,created_at);
CREATE INDEX IF NOT EXISTS jobs_company ON jobs(company_id,created_at);
CREATE INDEX IF NOT EXISTS interviews_company ON interviews(company_id,starts_at);
