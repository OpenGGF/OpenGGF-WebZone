-- Keep visibility independent of approval, storage and permanent digest withdrawals.
-- A replacement for a hidden mod must stay hidden until an admin restores it.
CREATE TABLE mod_visibility (
  id INTEGER PRIMARY KEY,
  mod TEXT NOT NULL,
  submission TEXT NOT NULL REFERENCES submissions (ref),
  hidden INTEGER NOT NULL CHECK (hidden IN (0,1)),
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX mod_visibility_latest ON mod_visibility (mod, id DESC);

CREATE VIEW mod_listings AS
  SELECT s.*, s.rowid AS submission_order, coalesce(v.hidden,0) AS hidden, coalesce(v.id,0) AS visibility_id,
    v.changed_by AS visibility_by, v.reason AS visibility_reason
  FROM submissions s LEFT JOIN mod_visibility v ON v.id = (
    SELECT id FROM mod_visibility WHERE mod = s.mod ORDER BY id DESC LIMIT 1
  );
