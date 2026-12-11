-- One-way problem reports: a person describes what went wrong, an administrator reads it.
-- There is no reply thread by design; the reporter sees the status of their own report.
CREATE TABLE "ProblemReport" (
  "id" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "pageUrl" TEXT,
  "category" TEXT NOT NULL DEFAULT 'OTHER',
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "adminNote" TEXT,
  "handledById" TEXT,
  "handledAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "ProblemReport_pkey" PRIMARY KEY ("id")
);

-- The administrator's queue: open reports, newest first.
CREATE INDEX "ProblemReport_status_createdAt_idx" ON "ProblemReport" ("status", "createdAt");
-- A person's own history, for the "your reports" view.
CREATE INDEX "ProblemReport_reporterId_createdAt_idx" ON "ProblemReport" ("reporterId", "createdAt");

ALTER TABLE "ProblemReport"
  ADD CONSTRAINT "ProblemReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProblemReport"
  ADD CONSTRAINT "ProblemReport_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
