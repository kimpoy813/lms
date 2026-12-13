-- A teacher's password that a student types to open a quiz, and the handling of late work:
-- a deduction for a student who takes the quiz after it closed, and none for a student the
-- teacher excused (docs/QUIZ-RULES.md "The password", docs/QUIZ-LATE-WORK.md).

-- ── The quiz: the password, and how late work counts ─────────────────────────
ALTER TABLE "Quiz" ADD COLUMN "accessCodeHash" TEXT;
ALTER TABLE "Quiz" ADD COLUMN "lateWorkEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Quiz" ADD COLUMN "latePenaltyPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quiz" ADD COLUMN "lateMaxDays" INTEGER;

-- ── The attempt: whether it was late or excused, and what was taken off ──────
CREATE TYPE "LateMark" AS ENUM ('LATE', 'EXCUSED', 'WAIVED');

ALTER TABLE "QuizAttempt" ADD COLUMN "excusedAt" TIMESTAMPTZ(3);
ALTER TABLE "QuizAttempt" ADD COLUMN "excusedById" TEXT;
ALTER TABLE "QuizAttempt" ADD COLUMN "lateMark" "LateMark";
ALTER TABLE "QuizAttempt" ADD COLUMN "lateMarkOverrideAt" TIMESTAMPTZ(3);
ALTER TABLE "QuizAttempt" ADD COLUMN "lateMarkNote" TEXT;
ALTER TABLE "QuizAttempt" ADD COLUMN "lateDays" INTEGER;
ALTER TABLE "QuizAttempt" ADD COLUMN "lateDeductionPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "QuizAttempt" ADD COLUMN "adjustedScore" DOUBLE PRECISION;

ALTER TABLE "QuizAttempt" ADD CONSTRAINT "QuizAttempt_excusedById_fkey"
  FOREIGN KEY ("excusedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── A student the teacher excused from a quiz ────────────────────────────────
CREATE TABLE "QuizExcusal" (
  "id" TEXT NOT NULL,
  "quizId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "reason" TEXT,
  "byId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuizExcusal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QuizExcusal_quizId_studentId_key" ON "QuizExcusal"("quizId", "studentId");
CREATE INDEX "QuizExcusal_studentId_idx" ON "QuizExcusal"("studentId");

ALTER TABLE "QuizExcusal" ADD CONSTRAINT "QuizExcusal_quizId_fkey"
  FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizExcusal" ADD CONSTRAINT "QuizExcusal_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizExcusal" ADD CONSTRAINT "QuizExcusal_byId_fkey"
  FOREIGN KEY ("byId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
