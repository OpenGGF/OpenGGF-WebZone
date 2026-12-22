-- Apply to the portal's own D1 database. Never store OAuth tokens or package bytes here.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  login TEXT NOT NULL,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_expiry ON sessions (expires);

CREATE TABLE submissions (
  ref TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  login TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  mod TEXT NOT NULL,
  version TEXT NOT NULL,
  version_key TEXT NOT NULL,
  base_game TEXT NOT NULL,
  kind TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  files TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  notes TEXT NOT NULL,
  licence TEXT NOT NULL,
  provenance TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'uploading' CHECK (state IN
    ('uploading','checking','review','cancelled','invalid','changes','rejected','expired','approved','superseded','withdrawn')),
  step INTEGER NOT NULL DEFAULT 0,
  feedback TEXT,
  reviewer TEXT,
  reviewed INTEGER,
  featured INTEGER NOT NULL DEFAULT 0,
  withdrawn_by TEXT,
  withdrawal TEXT,
  cleared INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX submissions_mine ON submissions (account, created);
CREATE INDEX submissions_recent ON submissions (created);
CREATE INDEX submissions_queue ON submissions (state, created);
CREATE INDEX submissions_identity ON submissions (mod, version_key);
CREATE INDEX submissions_digest ON submissions (sha256);
CREATE UNIQUE INDEX one_pending_per_creator ON submissions (account, mod)
  WHERE state IN ('uploading','checking','review');

-- Approval replaces the previous release in the same transaction. A later
-- withdrawal must never bring an older release back or release the owner's ID.
CREATE TRIGGER replace_release AFTER UPDATE OF state ON submissions
WHEN NEW.state = 'approved'
BEGIN
  UPDATE submissions SET state = 'superseded'
    WHERE mod = NEW.mod AND ref <> NEW.ref AND state = 'approved';
END;

CREATE TABLE reports (
  ref TEXT PRIMARY KEY,
  submission TEXT NOT NULL REFERENCES submissions (ref),
  reporter TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  reason TEXT NOT NULL,
  closed_by TEXT,
  UNIQUE (submission, reporter)
) STRICT;
CREATE INDEX reports_recent ON reports (created);
CREATE INDEX reports_reporter ON reports (reporter, created);
