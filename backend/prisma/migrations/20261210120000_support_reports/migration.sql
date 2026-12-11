-- A "report a problem" thread: one long-lived conversation per person with whichever
-- administrators are on duty, so a report is not lost when an administrator changes.
ALTER TABLE "Conversation" ADD COLUMN "isSupport" BOOLEAN NOT NULL DEFAULT false;

-- The report inbox is read by flag, so keep the lookup cheap as the table grows.
CREATE INDEX "Conversation_isSupport_lastMessageAt_idx" ON "Conversation" ("isSupport", "lastMessageAt" DESC);
