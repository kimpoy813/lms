-- Catalogue codes belong to a campus, not to the whole school.
--
-- One college can offer BSIT at its Main campus and again at Candon, with the same code, because
-- the two are separate records a registrar edits independently. So Department, AcademicProgram,
-- Course and Section each carry the campus their code is unique in, and the old school-wide unique
-- indexes become per-campus ones.
--
-- A campus is nullable: a record filed under a department that names no campus belongs to no
-- campus, and there at most one row may carry a given code. PostgreSQL treats NULLs as distinct in
-- a unique index, so a plain (schoolId, campusId, code) index would let two campus-less rows both
-- claim "IT 101". Partial unique indexes over COALESCE(campusId, '') say what is meant.

-- ── Programmes and courses gain a campus ─────────────────────────────────────
ALTER TABLE "AcademicProgram" ADD COLUMN "campusId" TEXT;
ALTER TABLE "Course" ADD COLUMN "campusId" TEXT;

-- Backfill from the department each record is filed under; a programme or course whose department
-- names no campus stays campus-less.
UPDATE "AcademicProgram" p
SET "campusId" = d."campusId"
FROM "Department" d
WHERE p."departmentId" = d."id" AND p."campusId" IS NULL;

UPDATE "Course" c
SET "campusId" = d."campusId"
FROM "Department" d
WHERE c."departmentId" = d."id" AND c."campusId" IS NULL;

-- ── The campus-wide uniques replace the school-wide ones ─────────────────────
DROP INDEX "Department_schoolId_code_key";
DROP INDEX "AcademicProgram_schoolId_code_key";
DROP INDEX "Course_schoolId_code_key";
DROP INDEX "Section_schoolId_name_key";

-- One row per (school, campus, code). COALESCE folds "no campus" into one bucket, so campus-less
-- rows still cannot share a code with each other.
CREATE UNIQUE INDEX "Department_schoolId_campusId_code_key"
  ON "Department" ("schoolId", COALESCE("campusId", ''), "code");
CREATE UNIQUE INDEX "AcademicProgram_schoolId_campusId_code_key"
  ON "AcademicProgram" ("schoolId", COALESCE("campusId", ''), "code");
CREATE UNIQUE INDEX "Course_schoolId_campusId_code_key"
  ON "Course" ("schoolId", COALESCE("campusId", ''), "code");
CREATE UNIQUE INDEX "Section_schoolId_campusId_name_key"
  ON "Section" ("schoolId", COALESCE("campusId", ''), "name");

CREATE INDEX "AcademicProgram_campusId_idx" ON "AcademicProgram" ("campusId");
CREATE INDEX "Course_campusId_idx" ON "Course" ("campusId");

ALTER TABLE "AcademicProgram" ADD CONSTRAINT "AcademicProgram_campusId_fkey"
  FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_campusId_fkey"
  FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
