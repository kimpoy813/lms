-- A random-question rule can draw from several topics at once.
--
-- A quiz that covers "Number systems" and "Logic gates" and nothing else could not say so: a rule
-- named one topic, or none. `topics` holds the chosen set; `topic` stays for the single one, and an
-- empty `topics` means `topic` (or any topic) decides as before.
ALTER TABLE "QuizQuestionPool" ADD COLUMN "topics" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
