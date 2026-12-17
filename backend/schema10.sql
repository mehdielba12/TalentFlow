-- Older QueueMail notifications do not identify their application. A candidate may
-- have several applications, so matching by recipient, subject or free text would
-- guess ownership. Remove these unlinked business notifications rather than retain
-- personal dossier data beyond its retention period or link it to the wrong dossier.
-- Linked notifications and unrelated personal/account notifications are preserved.
DELETE FROM notifications
WHERE application_id IS NULL AND subject IN (
 'Mise à jour de votre candidature',
 'Invitation à un entretien',
 'Entretien annulé',
 'Votre candidature a été reçue',
 'Votre candidature a été retirée',
 'Nouvelle candidature',
 'Candidature retirée'
);
DELETE FROM notifications
WHERE application_id IS NULL AND subject LIKE 'Entretien replanifié le %';
