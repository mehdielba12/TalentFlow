CREATE TABLE candidate_passports (
 candidate_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE passport_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 50),
 source_version integer NOT NULL CHECK(source_version>0),
 content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
 shared_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(application_id,revision)
);
-- Evidence cited in a review must never silently change. Deletion still follows retention.
CREATE FUNCTION immutable_passport_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Passport snapshots are immutable; share a new revision instead';
END $$;
CREATE TRIGGER passport_snapshot_immutable BEFORE UPDATE ON passport_snapshots
FOR EACH ROW EXECUTE FUNCTION immutable_passport_snapshot();
