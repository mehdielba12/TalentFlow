ALTER TABLE notifications ADD COLUMN application_id uuid REFERENCES applications ON DELETE CASCADE;
UPDATE notifications n SET application_id=(
 SELECT a.id FROM applications a JOIN jobs j ON j.id=a.job_id
 WHERE a.company_id=n.company_id AND (
 (n.subject='Nouvelle candidature' AND n.body=a.name || ' a postulé pour ' || j.title || '.') OR
 (n.subject='Candidature retirée' AND n.body=a.name))
 ORDER BY a.created_at DESC LIMIT 1
) WHERE n.company_id IS NOT NULL AND n.subject IN ('Nouvelle candidature','Candidature retirée');
