-- Extensions required by later migrations. Both ship with the official postgres image and are "trusted"
-- (can be created by a non-superuser database owner on PostgreSQL 13+).
--
-- btree_gist : lets the exclusion constraint on booking_assignments combine mechanic_id equality with
--              time-range overlap (double-booking guard).
-- pg_trgm    : trigram indexes for fast admin search on names, phones and registration numbers.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
