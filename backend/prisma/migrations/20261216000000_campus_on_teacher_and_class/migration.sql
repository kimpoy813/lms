-- A teacher belongs to a campus, and a class knows the campus and department it belongs to.
--
-- ISPSC has seven campuses, each with its own colleges, and a teacher works in one of them. Until
-- now only the department was recorded, and a class reached its campus through its section and
-- its department through its course, so neither could be filtered or shown without a join — and a
-- class with no section, or a section without a campus, could not be placed at all.
--
-- 1. TeacherProfile.campusId: the campus a teacher works in, offered at signup and on the profile.
--    Nullable, because a school that has not set its campuses up yet cannot require one.
ALTER TABLE "TeacherProfile" ADD COLUMN "campusId" TEXT;
ALTER TABLE "TeacherProfile" ADD CONSTRAINT "TeacherProfile_campusId_fkey"
  FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "TeacherProfile_campusId_idx" ON "TeacherProfile"("campusId");

-- 2. Class.campusId and Class.departmentId: copied from what the class is made of, so the list can
--    be filtered by campus or department and a class card can show them. A class takes its
--    campus from its section, else its course, else its teacher's campus — the same order the class
--    form offers sections in. The department comes from the course, else the section.
ALTER TABLE "Class" ADD COLUMN "campusId" TEXT;
ALTER TABLE "Class" ADD COLUMN "departmentId" TEXT;
ALTER TABLE "Class" ADD CONSTRAINT "Class_campusId_fkey"
  FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Class" ADD CONSTRAINT "Class_departmentId_fkey"
  FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Class_campusId_idx" ON "Class"("campusId");
CREATE INDEX "Class_departmentId_idx" ON "Class"("departmentId");

-- Fill in the classes that already exist, once, so the new filters are useful from the first day.
UPDATE "Class" c
   SET "campusId" = COALESCE(s."campusId", co."campusId", tp."campusId"),
       "departmentId" = COALESCE(co."departmentId", s."departmentId")
  FROM "Class" base
  LEFT JOIN "Section" s ON s."id" = base."sectionId"
  LEFT JOIN "Course" co ON co."id" = base."courseId"
  LEFT JOIN "TeacherProfile" tp ON tp."userId" = base."teacherId"
 WHERE c."id" = base."id";

-- A teacher's campus is also filled in from their college's campus, where the college names one:
-- that is how the catalogue already records where a department sits, and it saves every teacher
-- of a campus from picking it by hand.
UPDATE "TeacherProfile" tp
   SET "campusId" = d."campusId"
  FROM "Department" d
 WHERE tp."departmentId" = d."id" AND tp."campusId" IS NULL AND d."campusId" IS NOT NULL;
