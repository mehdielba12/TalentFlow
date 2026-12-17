CREATE FUNCTION queue_calendar_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO calendar_sync(interview_id,user_id,provider)
 SELECT NEW.id,c.user_id,c.provider FROM calendar_connections c
 WHERE c.user_id=NEW.interviewer_id OR EXISTS(SELECT 1 FROM calendar_events e WHERE e.interview_id=NEW.id AND e.user_id=c.user_id AND e.provider=c.provider);
 RETURN NEW;
END $$;
CREATE TRIGGER interviews_calendar AFTER INSERT OR UPDATE ON interviews FOR EACH ROW EXECUTE FUNCTION queue_calendar_change();
