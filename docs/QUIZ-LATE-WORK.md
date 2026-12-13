# The password of a quiz, and late work

Two things that decide **who may open a quiz, and what it costs to open it late**:

1. A **password** the teacher shows in class. A student types it before the quiz opens.
2. A **lateness rule**: a student who starts after the closing time may still take the quiz, and
   a percentage is taken off per whole day late. A student the teacher **excused** pays nothing.

Neither changes how a quiz is marked: the answers are marked as always, and the deduction comes
off the score afterwards. The score that counts — in the quiz, in the review the student sees and
in the gradebook column — is the score after the deduction.

## The password

*New quiz* or *Edit* → **Access and late work** → **Password to open the quiz**.

| In the form | What happens |
|---|---|
| Empty | No password: the quiz opens as before |
| Typed (3–40 characters) | The password is saved, and the form shows it once with **Copy**, so that it can be written on the board |
| **Remove**, on a quiz that has one | The quiz opens with no password again |

The password is kept as a **scrypt hash**, the same way as a user's password
(`backend/src/lib/password.js`): nobody — not the class teacher, not an administrator — can read
it back. That is why the form says *a password is set* rather than showing the old one, and why
the only way to change it is to type a new one. A password that is lost is replaced, not
recovered.

A student sees **Password** in the dialog that starts the quiz, and the Start button stays
disabled until something is typed. A wrong password keeps the dialog open with a message; the
server answers `403 QUIZ_PASSWORD_REQUIRED`, and no attempt is created by a refused press. With
the right password, pressing Start again continues the same flow.

The password is asked for **before** anything else is decided: a student who has used every
attempt is told about the password first, and only then that there is nothing left. A student who
is resuming an attempt that is already running is not asked again: they proved they were let in
when they started. Changing or removing the password does not touch attempts that exist.

When a quiz is posted to several classes at once, each copy gets the same password.

## Late work

*Edit* → **Access and late work** → **Accept late work, with a deduction**.

| Setting | Meaning |
|---|---|
| Accept late work | Off (the default): after the closing time the quiz is closed, as before |
| Taken off per day (%) | The percentage of the attempt's total taken off for each whole day late |
| Stops growing after (days) | Nothing more is taken off after that many days; empty: it keeps growing |

**Late is measured from when the student started**, not from when they handed in. An attempt that
was started within the window is worked on within its own clock (the time limit, at most until
the quiz closes), so handing it in later is not lateness. An attempt that was started after the
closing time is late for every whole day between the closing time and the start — **rounding up**:
an hour late is one day. The attempt gets its full time limit: it is not cut short by a closing
time that has already passed.

The percentage is capped at 100, and the score never goes below zero. The deduction is applied to
the attempt's total, which can be 0 for an attempt that is waiting for the teacher (an essay, a
file): the deduction is applied when that marking finishes, and again on every recheck, so it is
always the current total that is reduced.

| Days late | 10% a day | 10% a day, stops after 2 days |
|---|---|---|
| same day | 0% | 0% |
| 1 hour | 10% | 10% |
| 1 day 1 hour | 20% | 20% |
| 9 days | 90% | 20% |

Turning the rule on or off does not move attempts that are already finished: each attempt keeps
the mark and the percentage it was given.

## Excused students

A student can be excused from a quiz — an illness, a competition, a family matter. On
**Results**, the menu at the right of a student's row offers **Excuse from this quiz**, with an
optional reason. The student is excused for that quiz alone.

An excused student:

- may start the quiz **after it closed**, even when the quiz does not accept late work;
- has **nothing taken off** for lateness, however late they start;
- is **not counted as missing** the quiz when they do not take it: the results show **Excused**
  instead of **Missed**, and the reason is shown to the teacher.

The student is told that they are excused, and given the reason (“excused from this quiz: at the
regional sports meet”). They are not told which teacher wrote it.

The excuse can be given before or after the attempt. Excusing after the fact takes the deduction
off the attempts the student already has; taking the excuse back (**Take the excusal back**) puts
the quiz's rule back, restating the deduction from the attempt's own dates.

## Your decision about one attempt

Under the lateness panel of an attempt (**Results** → the student → the attempt) a teacher can
decide about that attempt alone:

| You choose | What happens |
|---|---|
| **Late: the deduction applies** | The quiz's rule; you may give a percentage of your own instead |
| **Nothing taken off** | Waived: the student was late for a reason you accept, and the rule is set aside |
| **Nothing taken off, excused** | Excused: the attempt is marked as excused, as if the student had been excused from the quiz |
| **No decision** | The quiz's rule decides again |

A note can be written with the decision; the student is notified of the decision and the note,
and every decision is written to the audit log.

## What the student sees

| Where | What |
|---|---|
| The quiz page, before starting | *You are taking this quiz late* with the closing time and what a day costs; or *You are excused from this quiz* |
| The attempt after submitting | The score, then a line saying how late they were, what was taken off, and the score before it |
| The result panel | The score, the percentage, and (with the lateness line) why it is lower |
| The attempts list | The score that counts, as always |

The lateness line appears only once the score is visible to the student (the quiz's after-submit
setting, or the released results), so that a hidden score is not revealed through the deduction.

## The gradebook

The quiz's column receives the percentage of the **score after the deduction**, like any other
score. A student whose attempt waits for grading is not written to the column until the marking
is finished, as before. If the period is locked, the score is brought over when it is unlocked
(the same rule as any quiz).

## Code

| What | Where |
|---|---|
| The rules (pure): whole days, the percentage, the mark, the adjusted score, where a late student stands | `backend/src/modules/quizzes/lateWork.js` |
| Saving the password: create, edit, each copy of a posted quiz | `backend/src/modules/quizzes/routes.js` (`body`, `createQuizBody`, `PATCH /:quizId`) |
| Asking for it: `startability`, `POST /:quizId/attempts` | `backend/src/modules/quizzes/routes.js` |
| Applying the deduction: `finalizeAttempt`, `settleLateWork`, `syncQuizGrade` | `backend/src/modules/quizzes/routes.js` |
| Excusing: `POST /:quizId/excusals`, `DELETE /:quizId/excusals/:studentId` | `backend/src/modules/quizzes/routes.js` |
| Deciding about one attempt: `PATCH /attempts/:attemptId/late` | `backend/src/modules/quizzes/routes.js` |
| The teacher's side: the settings, the results and the attempt dialog | `frontend/src/pages/classes/QuizDialog.jsx`, `QuizResults.jsx` |
| The student's side: the password, the late and excused notices | `frontend/src/pages/classes/QuizDetail.jsx`, `QuizAttempt.jsx` |
| Tests | `backend/tests/unit/late-work.test.js`, `backend/tests/api/quiz-late-work.test.js`, `frontend/src/pages/classes/QuizDetail.test.jsx`, `QuizResults.test.jsx` |
