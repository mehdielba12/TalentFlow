-- Independent, sealed panel reviews. All new dossier data follows retention deletion.
CREATE TABLE decision_rooms (
 application_id uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
 criteria jsonb NOT NULL CHECK(jsonb_typeof(criteria)='array' AND jsonb_array_length(criteria) BETWEEN 1 AND 8),
 version integer NOT NULL DEFAULT 1,
 conclusion text CHECK(conclusion IN ('Advance','Hold','Reject')),
 reason text NOT NULL DEFAULT '',
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 CHECK((conclusion IS NULL AND decided_at IS NULL) OR (conclusion IS NOT NULL AND decided_at IS NOT NULL AND length(reason) BETWEEN 1 AND 4000))
);
CREATE TABLE decision_reviews (
 application_id uuid NOT NULL REFERENCES decision_rooms(application_id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id),
 scores jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(scores)='array'),
 summary text NOT NULL DEFAULT '' CHECK(length(summary)<=2000),
 recommendation text NOT NULL DEFAULT '' CHECK(recommendation IN ('','Advance','Hold','Reject')),
 version integer NOT NULL DEFAULT 1,
 submitted_at timestamptz,
 PRIMARY KEY(application_id,user_id)
);
CREATE TABLE candidate_journey (
 application_id uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
 next_step text NOT NULL CHECK(length(next_step) BETWEEN 1 AND 300),
 details text NOT NULL CHECK(length(details)<=1500),
 action_owner text NOT NULL CHECK(action_owner IN ('Team','Candidate')),
 due_at timestamptz NOT NULL,
 published_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 version integer NOT NULL DEFAULT 1,
 CHECK(completed_at IS NULL OR action_owner='Candidate')
);
CREATE INDEX candidate_journey_due ON candidate_journey(due_at,application_id);
