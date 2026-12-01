-- 0009_expense_pot_paid.sql
-- Allow an expense to be paid straight from its pot (no partner fronted the cash),
-- by making expenses.paid_by_user_id NULLABLE:
--   paid_by_user_id = <user>  → a partner paid; they are reimbursed in full (unchanged).
--   paid_by_user_id = NULL    → paid from the category's pot; NOBODY is reimbursed, so
--                               the pot (and the month's distributable total) just drops
--                               by the amount. The pot is the one `category` already points
--                               at (car → car pot, agency → travel pot); the admin UI keeps
--                               payer-pot and category in lockstep, so NULL is unambiguous.
-- SQLite can't drop a NOT NULL constraint in place, so rebuild the table (same columns,
-- CHECKs and index; only the NOT NULL on paid_by_user_id is removed).

PRAGMA foreign_keys=OFF;

CREATE TABLE expenses_new (
  id              INTEGER PRIMARY KEY,
  date            TEXT NOT NULL,            -- ISO; month derived from this
  amount          INTEGER NOT NULL,
  reason          TEXT CHECK (reason IN
                    ('Tax','Insurance','Service','VLTD Recharge','Oil Refill','EMI','Miscellaneous')),
  category        TEXT NOT NULL CHECK (category IN ('car','agency')), -- reduces car vs travel pool
  paid_by_user_id INTEGER REFERENCES users(id),                      -- partner, or NULL = paid from the pot
  remarks         TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO expenses_new (id, date, amount, reason, category, paid_by_user_id, remarks, created_at)
  SELECT id, date, amount, reason, category, paid_by_user_id, remarks, created_at FROM expenses;

DROP TABLE expenses;
ALTER TABLE expenses_new RENAME TO expenses;

CREATE INDEX idx_expenses_date ON expenses(date);

PRAGMA foreign_keys=ON;
