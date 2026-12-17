DELETE FROM notifications WHERE body LIKE '%?token=%';
ALTER TABLE calendar_events ADD COLUMN user_id uuid REFERENCES users;
ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_pkey;
ALTER TABLE calendar_events ADD PRIMARY KEY(interview_id,provider,user_id);
CREATE INDEX calendar_pending ON calendar_sync(next_attempt) WHERE done_at IS NULL;
