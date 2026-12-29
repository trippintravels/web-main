-- 0010_customers.sql — normalise customer identity into its own registry.
--
-- Until now the customer's name/phone lived only as inline columns on
-- travel_bookings; car_bookings had no customer at all. This introduces a shared
-- `customers` registry (phone-keyed) that BOTH booking types link to via a nullable
-- customer_id:
--   * standalone car bookings get their own customer (nullable for now — admin
--     backfills the older rows, then we make it mandatory in a later migration);
--   * travel-linked car bookings (origin='travel') keep customer_id NULL and inherit
--     the passenger from their parent travel booking (resolved by a COALESCE join in
--     the Worker — see CAR_JOIN);
--   * travel bookings move fully onto the registry: we backfill a customer row from
--     each existing booking (MERGING rows that share a phone), link travel.customer_id,
--     then DROP the old inline customer_name / customer_phone columns.
--
-- The Worker keeps exposing customer_name / customer_phone as JOINed aliases, so every
-- downstream reader (dashboard, settlement, PDF, export) is unchanged.
--
-- PRE-CHECK (run before applying — expect 0; a travel booking with a name but a blank
-- phone can't be auto-linked and would lose its name when the columns are dropped):
--   SELECT COUNT(*) FROM travel_bookings
--   WHERE (customer_phone IS NULL OR customer_phone = '')
--     AND customer_name IS NOT NULL AND customer_name <> '';
-- If that is > 0, stop and handle those rows by hand before running this migration.

PRAGMA foreign_keys = ON;

CREATE TABLE customers (
  id         INTEGER PRIMARY KEY,
  name       TEXT,                                   -- nullable while backfilling old data
  phone      TEXT,                                   -- the registry key (lookup / dedup)
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- one registry row per real phone; blank/NULL phones aren't deduped
CREATE UNIQUE INDEX idx_customers_phone ON customers(phone) WHERE phone IS NOT NULL AND phone <> '';

-- link columns (nullable: car stays null until backfilled; travel is backfilled below)
ALTER TABLE travel_bookings ADD COLUMN customer_id INTEGER REFERENCES customers(id);
ALTER TABLE car_bookings    ADD COLUMN customer_id INTEGER REFERENCES customers(id);

-- backfill the registry from existing travel bookings, MERGING by phone
INSERT INTO customers (name, phone)
  SELECT MIN(customer_name), customer_phone
  FROM travel_bookings
  WHERE customer_phone IS NOT NULL AND customer_phone <> ''
  GROUP BY customer_phone;

-- link each phoned travel booking to its registry customer
UPDATE travel_bookings
  SET customer_id = (SELECT c.id FROM customers c WHERE c.phone = travel_bookings.customer_phone)
  WHERE customer_phone IS NOT NULL AND customer_phone <> '';

-- drop the now-redundant inline columns (data lives in customers from here on).
-- Plain columns, not indexed / not in any constraint → DROP COLUMN is safe and leaves
-- the child FKs (car_bookings, travel_booking_hotels → travel_bookings.id) untouched.
ALTER TABLE travel_bookings DROP COLUMN customer_name;
ALTER TABLE travel_bookings DROP COLUMN customer_phone;
