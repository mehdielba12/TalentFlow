ALTER TABLE candidate_journey ADD COLUMN cycle integer NOT NULL DEFAULT 1;
ALTER TABLE candidate_journey ADD COLUMN responsible_user_id uuid REFERENCES users;
ALTER TABLE candidate_journey ADD COLUMN last_checked_at timestamptz NOT NULL DEFAULT '-infinity';
ALTER TABLE users ADD COLUMN journey_in_app boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN journey_email boolean NOT NULL DEFAULT false;
CREATE TABLE journey_policies (
 company_id uuid PRIMARY KEY REFERENCES companies,
 enabled boolean NOT NULL DEFAULT false,
 reminder_days integer NOT NULL DEFAULT 1 CHECK(reminder_days BETWEEN 1 AND 10),
 overdue_days integer NOT NULL DEFAULT 0 CHECK(overdue_days BETWEEN 0 AND 10),
 day_mask integer NOT NULL DEFAULT 31 CHECK(day_mask BETWEEN 1 AND 127),
 start_hour integer NOT NULL DEFAULT 9 CHECK(start_hour BETWEEN 0 AND 22),
 end_hour integer NOT NULL DEFAULT 17 CHECK(end_hour BETWEEN 1 AND 23 AND end_hour>start_hour),
 holidays date[] NOT NULL DEFAULT '{}' CHECK(cardinality(holidays)<=366),
 version integer NOT NULL DEFAULT 1
);
CREATE TABLE journey_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 application_id uuid NOT NULL REFERENCES applications ON DELETE CASCADE,
 company_id uuid NOT NULL REFERENCES companies,
 cycle integer NOT NULL,
 kind text NOT NULL CHECK(kind IN ('BeforeDue','Overdue','CandidateCompleted')),
 recipient_count integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(application_id,cycle,kind)
);
CREATE INDEX journey_events_company ON journey_events(company_id,created_at DESC,id);
CREATE INDEX journey_responsible ON candidate_journey(responsible_user_id,due_at);
ALTER TABLE mail_outbox ADD COLUMN journey_event_id uuid REFERENCES journey_events ON DELETE CASCADE;
ALTER TABLE mail_outbox ADD COLUMN cancelled_at timestamptz;
CREATE UNIQUE INDEX journey_mail_once ON mail_outbox(journey_event_id,recipient) WHERE journey_event_id IS NOT NULL;
