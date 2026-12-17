CREATE TABLE candidate_journal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 interview_id uuid REFERENCES interviews(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('Message','Preparation','Feedback')),
 stage text NOT NULL,
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
 format text NOT NULL DEFAULT '' CHECK(format IN ('','Video','Phone','Onsite')),
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz,
 CHECK((kind='Preparation' AND interview_id IS NOT NULL AND format<>'') OR (kind<>'Preparation' AND interview_id IS NULL AND format=''))
);
CREATE INDEX candidate_journal_application ON candidate_journal(application_id,created_at,id);
