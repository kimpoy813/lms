-- "Opening soon" reminders for assignments and quizzes: one per item, about a day before it
-- opens, to students who have not started. The closing reminders already use "reminderSentAt";
-- opening needs its own marker so both can be sent once each.
ALTER TABLE "Assignment" ADD COLUMN "openingReminderSentAt" TIMESTAMP(3) WITH TIME ZONE;
ALTER TABLE "Quiz" ADD COLUMN "openingReminderSentAt" TIMESTAMP(3) WITH TIME ZONE;
