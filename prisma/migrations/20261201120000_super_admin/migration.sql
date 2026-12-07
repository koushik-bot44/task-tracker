-- The super admin (2026-12-01): a flag on a CEO-role account. Additive; every
-- existing account reads false.
ALTER TABLE "User" ADD COLUMN "superAdmin" BOOLEAN NOT NULL DEFAULT false;
