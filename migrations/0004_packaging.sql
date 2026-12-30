-- When a check fails for a reason we can fix, the submission waits here for us
-- and the creator does nothing. The submission itself stays in state `checking`,
-- so earlier code simply leaves it alone. This migration only adds a table.
CREATE TABLE packaging (
  submission TEXT PRIMARY KEY, -- A ref from submissions or java_submissions.
  state TEXT NOT NULL CHECK (state IN ('needed','done')),
  reason TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '', -- Quotes the submission. For reviewers only.
  -- What the creator sent, kept beside the copy we repaired.
  original TEXT,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt <= 5),
  pending TEXT,
  changes TEXT,
  diff TEXT,
  -- At most one question per submission, so nobody goes back and forth.
  question TEXT,
  asked_by TEXT,
  asked INTEGER,
  answer TEXT,
  answered INTEGER
) STRICT;
CREATE INDEX packaging_needed ON packaging (state, submission);
