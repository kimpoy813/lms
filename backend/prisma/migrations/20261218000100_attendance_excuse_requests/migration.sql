-- Excuse letters filed for one class date. The date must be a day the class actually meets:
-- the API refuses a date with no class and answers with the next real class dates instead.
CREATE TABLE "AttendanceExcuseRequest" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "forDate" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3) WITH TIME ZONE,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "AttendanceExcuseRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AttendanceExcuseRequest_classId_forDate_idx" ON "AttendanceExcuseRequest"("classId", "forDate");
CREATE INDEX "AttendanceExcuseRequest_studentId_status_idx" ON "AttendanceExcuseRequest"("studentId", "status");

ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceExcuseRequest" ADD CONSTRAINT "AttendanceExcuseRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "File" ADD COLUMN "excuseRequestId" TEXT;

CREATE INDEX "File_excuseRequestId_idx" ON "File"("excuseRequestId");

ALTER TABLE "File" ADD CONSTRAINT "File_excuseRequestId_fkey" FOREIGN KEY ("excuseRequestId") REFERENCES "AttendanceExcuseRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
