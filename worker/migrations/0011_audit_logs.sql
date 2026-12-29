-- Audit log — an immutable, append-only trail of every mutating admin action
-- (logins, creates, edits, deletes, payments, settlements, uploads, …). Written
-- application-side by the Worker at its single write chokepoint (handleAdmin), NOT
-- by DB triggers: SQLite/D1 triggers can't see the acting user, can't name a
-- semantic action, and can't record a login. The Worker already holds the row it
-- changed and the Access-authenticated email, so it logs richer data than a trigger
-- ever could, and appends the row via ctx.waitUntil() so it adds no request latency.
--
-- Design notes:
--  * actor_email is the frozen identity (from Cloudflare Access; see the Worker).
--    We deliberately store ONLY the email — the display name is resolved by a LEFT
--    JOIN to users at read time, so a write never costs a users lookup (the hard
--    efficiency goal: logins/creates/deletes add zero extra reads; only an EDIT
--    reads the old row, to diff it).
--  * changes_json holds a field-level {from,to} diff for edits, or a whitelisted
--    snapshot of the row for creates/deletes.
--  * meta_json holds request context (ip, country, user_agent, method, path).
--  * Rows are never updated or deleted by the app except by the >24-month pruner
--    (a daily Cron Trigger → the Worker's scheduled() handler).

CREATE TABLE audit_logs (
  id           INTEGER PRIMARY KEY,                      -- ascending by insert → ORDER BY id DESC is the feed
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),  -- UTC, as stored (shown in local time on screen)

  actor_email  TEXT,                                     -- lowercased Cloudflare Access email (null only in dev with no DEV_ACTOR_EMAIL)
  action       TEXT NOT NULL,                            -- login | create | update | cancel | restore | delete | deactivate
                                                         --   | payment.record | payment.delete | settle | unsettle | upload | file.delete
  entity       TEXT,                                     -- travel_booking | car_booking | payment | expense | car | driver | user
                                                         --   | customer | enquiry | settlement | split_config | file | session
  entity_id    INTEGER,                                  -- numeric id of the affected row (null for file/session)
  entity_label TEXT,                                     -- human handle: display_id (T6/C2/E1), car reg, partner name, R2 key, …

  summary      TEXT,                                     -- precomputed one-liner ("Recorded ₹5,000 against T6")
  changes_json TEXT,                                     -- edit: {field:{from,to}}; create/delete: row snapshot
  meta_json    TEXT                                      -- {ip, country, user_agent, method, path}
);

CREATE INDEX idx_audit_created ON audit_logs(created_at);          -- prune + date-range filters
CREATE INDEX idx_audit_entity  ON audit_logs(entity, entity_id);   -- "this record's history"
CREATE INDEX idx_audit_actor   ON audit_logs(actor_email);         -- "this person's activity"
CREATE INDEX idx_audit_action  ON audit_logs(action);              -- action filter
