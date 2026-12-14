-- The order a teacher arranged their own class cards in, kept with the account.
--
-- It was kept in the browser before, which meant the phone showed a different order from the
-- laptop even for the same teacher. A class card's order is the teacher's own preference, like
-- their campus, so it belongs on their profile and follows them to every device.
--
-- It is a plain list of class ids, first to last, so a class that is archived, deleted or
-- reassigned simply drops out of the list when it is no longer taught; nothing here is a
-- relation and nothing needs to be kept in step when a class goes away. The column is added in
-- one statement with its default, which PostgreSQL applies to the existing rows as a catalogue
-- change rather than by rewriting the table.
ALTER TABLE "TeacherProfile" ADD COLUMN "classOrder" JSONB NOT NULL DEFAULT '[]';

-- What each teacher arranged in their browser before this existed, where that arrangement came
-- from a browser that stored it as "discenda.classOrder.<user id>": a flat object keyed by user
-- in a short-lived cache would be the only way to see it, and it is not worth a column of its
-- own. Instead the list starts empty for everyone, which shows the classes in the order the
-- server gives them — the same as a browser that had never been arranged — and the first drag
-- they make is saved to the account from then on.
