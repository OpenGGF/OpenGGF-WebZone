-- Java mods never share a table with data packs. The data-pack checker, export
-- and signed gallery only read `submissions`, including after a code rollback.
-- This migration only adds objects, so apply it before deploying the new code.
CREATE TABLE java_submissions (
  ref TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  login TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  mod TEXT NOT NULL,
  version TEXT NOT NULL,
  version_key TEXT NOT NULL,
  games TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  files TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  notes TEXT NOT NULL,
  licence TEXT NOT NULL,
  provenance TEXT NOT NULL,
  repository TEXT,
  facts TEXT,
  state TEXT NOT NULL DEFAULT 'uploading' CHECK (state IN
    ('uploading','checking','review','cancelled','invalid','changes','rejected','expired','approved','superseded','withdrawn')),
  step INTEGER NOT NULL DEFAULT 0,
  feedback TEXT,
  reviewer TEXT,
  reviewed INTEGER,
  source_read INTEGER NOT NULL DEFAULT 0,
  build_tested INTEGER NOT NULL DEFAULT 0,
  build_sha256 TEXT,
  withdrawn_by TEXT,
  withdrawal TEXT,
  cleared INTEGER NOT NULL DEFAULT 0,
  -- An approval without both reviewer statements and our build can't be stored.
  CHECK (state NOT IN ('approved','superseded') OR
    (facts IS NOT NULL AND source_read = 1 AND build_tested = 1 AND build_sha256 IS NOT NULL))
) STRICT;
CREATE INDEX java_submissions_mine ON java_submissions (account, created);
CREATE INDEX java_submissions_recent ON java_submissions (created);
CREATE INDEX java_submissions_queue ON java_submissions (state, created);
CREATE INDEX java_submissions_identity ON java_submissions (mod, version_key);
CREATE INDEX java_submissions_digest ON java_submissions (sha256);
CREATE INDEX java_submissions_build ON java_submissions (build_sha256);
CREATE UNIQUE INDEX one_pending_java_mod_per_creator ON java_submissions (account, mod)
  WHERE state IN ('uploading','checking','review');

CREATE TRIGGER replace_java_release AFTER UPDATE OF state ON java_submissions
WHEN NEW.state = 'approved'
BEGIN
  UPDATE java_submissions SET state = 'superseded'
    WHERE mod = NEW.mod AND ref <> NEW.ref AND state = 'approved';
END;

CREATE TABLE java_reports (
  ref TEXT PRIMARY KEY,
  submission TEXT NOT NULL REFERENCES java_submissions (ref),
  reporter TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  reason TEXT NOT NULL,
  closed_by TEXT,
  UNIQUE (submission, reporter)
) STRICT;
CREATE INDEX java_reports_recent ON java_reports (created);
CREATE INDEX java_reports_reporter ON java_reports (reporter, created);

CREATE TABLE java_visibility (
  id INTEGER PRIMARY KEY,
  mod TEXT NOT NULL,
  submission TEXT NOT NULL REFERENCES java_submissions (ref),
  hidden INTEGER NOT NULL CHECK (hidden IN (0,1)),
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX java_visibility_latest ON java_visibility (mod, id DESC);

CREATE VIEW java_listings AS
  SELECT s.*, s.rowid AS submission_order, coalesce(v.hidden,0) AS hidden, coalesce(v.id,0) AS visibility_id,
    v.changed_by AS visibility_by, v.reason AS visibility_reason
  FROM java_submissions s LEFT JOIN java_visibility v ON v.id = (
    SELECT id FROM java_visibility WHERE mod = s.mod ORDER BY id DESC LIMIT 1
  );

-- Account limits, storage and report limits cover both kinds of submission.
-- Neither view holds a reference or text, so nothing can be exported through them.
CREATE VIEW all_submissions AS
  SELECT account,mod,created,state,bytes,cleared FROM submissions
  UNION ALL SELECT account,mod,created,state,bytes,cleared FROM java_submissions;
CREATE VIEW all_reports AS
  SELECT reporter,created,closed_by FROM reports
  UNION ALL SELECT reporter,created,closed_by FROM java_reports;
