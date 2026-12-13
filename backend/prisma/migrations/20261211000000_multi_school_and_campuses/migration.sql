-- Several schools in one installation, each with its own catalogue, and the campuses inside a
-- school that the section lists (and so the class form) are filtered by.
--
-- An existing installation keeps working unchanged: every record in it is placed in one school,
-- "Main school", which becomes the default. A deployment that already knows what its school is
-- called can say so (DISCENDA_SCHOOL_NAME / DISCENDA_SCHOOL_CODE, read from the session by
-- scripts/migrate-deploy.js). `npm run db:seed` renames the school the first time an
-- administrator sets the institution name under Settings.

-- ── Schools ──────────────────────────────────────────────────────────────────
CREATE TABLE "School" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "shortName" TEXT,
  "kind" TEXT NOT NULL DEFAULT 'COLLEGE',
  "address" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Manila',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "School_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "School_code_key" ON "School"("code");
CREATE INDEX "School_isActive_idx" ON "School"("isActive");
-- Exactly one default school, enforced by the database as well as by the application.
CREATE UNIQUE INDEX "School_single_default" ON "School"((1)) WHERE "isDefault" = true;

INSERT INTO "School" ("id", "code", "name", "shortName", "kind", "isDefault", "updatedAt")
VALUES (
  'school-main',
  COALESCE(NULLIF(current_setting('discenda.school_code', true), ''), 'MAIN'),
  COALESCE(NULLIF(current_setting('discenda.school_name', true), ''), 'Main school'),
  NULL,
  'COLLEGE',
  true,
  CURRENT_TIMESTAMP
)
-- A database that already has a school of its own (the test database is created once and shared by
-- every test file) keeps it: only a database without one gets the main school here.
ON CONFLICT ("id") DO NOTHING;

-- ── Campuses ─────────────────────────────────────────────────────────────────
CREATE TABLE "Campus" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "shortName" TEXT,
  "address" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Campus_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Campus_schoolId_code_key" ON "Campus"("schoolId", "code");
CREATE INDEX "Campus_schoolId_idx" ON "Campus"("schoolId");

-- ── School columns on the catalogue, people and classes ─────────────────────
ALTER TABLE "Class" ADD COLUMN "schoolId" TEXT;
UPDATE "Class" SET "schoolId" = 'school-main';
ALTER TABLE "Class" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "User" ADD COLUMN "schoolId" TEXT;
UPDATE "User" SET "schoolId" = 'school-main';

ALTER TABLE "StudentProfile" ADD COLUMN "schoolId" TEXT;
UPDATE "StudentProfile" SET "schoolId" = 'school-main';
ALTER TABLE "StudentProfile" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "Department" ADD COLUMN "schoolId" TEXT;
ALTER TABLE "Department" ADD COLUMN "campusId" TEXT;
UPDATE "Department" SET "schoolId" = 'school-main';
ALTER TABLE "Department" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "AcademicProgram" ADD COLUMN "schoolId" TEXT;
UPDATE "AcademicProgram" SET "schoolId" = 'school-main';
ALTER TABLE "AcademicProgram" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "AcademicYear" ADD COLUMN "schoolId" TEXT;
UPDATE "AcademicYear" SET "schoolId" = 'school-main';
ALTER TABLE "AcademicYear" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "Semester" ADD COLUMN "schoolId" TEXT;
UPDATE "Semester" SET "schoolId" = 'school-main';
ALTER TABLE "Semester" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "Course" ADD COLUMN "schoolId" TEXT;
UPDATE "Course" SET "schoolId" = 'school-main';
ALTER TABLE "Course" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "Section" ADD COLUMN "schoolId" TEXT;
ALTER TABLE "Section" ADD COLUMN "campusId" TEXT;
ALTER TABLE "Section" ADD COLUMN "departmentId" TEXT;
UPDATE "Section" SET "schoolId" = 'school-main';
ALTER TABLE "Section" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "GradingScale" ADD COLUMN "schoolId" TEXT;
UPDATE "GradingScale" SET "schoolId" = 'school-main';
ALTER TABLE "GradingScale" ALTER COLUMN "schoolId" SET NOT NULL;

-- ── Codes and names are unique inside a school, not across the installation ──
DROP INDEX "Department_code_key";
CREATE UNIQUE INDEX "Department_schoolId_code_key" ON "Department"("schoolId", "code");
CREATE INDEX "Department_schoolId_idx" ON "Department"("schoolId");
CREATE INDEX "Department_campusId_idx" ON "Department"("campusId");

DROP INDEX "AcademicProgram_code_key";
CREATE UNIQUE INDEX "AcademicProgram_schoolId_code_key" ON "AcademicProgram"("schoolId", "code");
CREATE INDEX "AcademicProgram_schoolId_idx" ON "AcademicProgram"("schoolId");

DROP INDEX "AcademicYear_name_key";
CREATE UNIQUE INDEX "AcademicYear_schoolId_name_key" ON "AcademicYear"("schoolId", "name");
CREATE INDEX "AcademicYear_schoolId_idx" ON "AcademicYear"("schoolId");

CREATE INDEX "Semester_schoolId_idx" ON "Semester"("schoolId");

DROP INDEX "Course_code_key";
CREATE UNIQUE INDEX "Course_schoolId_code_key" ON "Course"("schoolId", "code");
CREATE INDEX "Course_schoolId_idx" ON "Course"("schoolId");

DROP INDEX "Section_name_key";
CREATE UNIQUE INDEX "Section_schoolId_name_key" ON "Section"("schoolId", "name");
CREATE INDEX "Section_schoolId_idx" ON "Section"("schoolId");
CREATE INDEX "Section_campusId_idx" ON "Section"("campusId");
CREATE INDEX "Section_departmentId_idx" ON "Section"("departmentId");

DROP INDEX "GradingScale_name_key";
CREATE UNIQUE INDEX "GradingScale_schoolId_name_key" ON "GradingScale"("schoolId", "name");
CREATE INDEX "GradingScale_schoolId_idx" ON "GradingScale"("schoolId");

DROP INDEX "StudentProfile_studentNumber_key";
CREATE UNIQUE INDEX "StudentProfile_schoolId_studentNumber_key" ON "StudentProfile"("schoolId", "studentNumber");
CREATE INDEX "StudentProfile_schoolId_idx" ON "StudentProfile"("schoolId");

CREATE INDEX "Class_schoolId_idx" ON "Class"("schoolId");
CREATE INDEX "User_schoolId_idx" ON "User"("schoolId");

-- ── Foreign keys ─────────────────────────────────────────────────────────────
ALTER TABLE "Campus" ADD CONSTRAINT "Campus_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "User" ADD CONSTRAINT "User_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Department" ADD CONSTRAINT "Department_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Department" ADD CONSTRAINT "Department_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AcademicProgram" ADD CONSTRAINT "AcademicProgram_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AcademicYear" ADD CONSTRAINT "AcademicYear_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Semester" ADD CONSTRAINT "Semester_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Section" ADD CONSTRAINT "Section_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Section" ADD CONSTRAINT "Section_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Section" ADD CONSTRAINT "Section_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "GradingScale" ADD CONSTRAINT "GradingScale_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Class" ADD CONSTRAINT "Class_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
