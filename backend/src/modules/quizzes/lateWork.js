// Late work in quizzes, and the password a student types to open one (pure). See
// docs/QUIZ-LATE-WORK.md.
//
// A teacher may let a student take a quiz after it closed. That is late work, and the teacher
// decides what it costs: a percentage off per whole day after the closing time, up to a number
// of days. A student the teacher excused — ill, at a competition, kept by a family matter — is
// late too, but nothing is taken off. The same holds for an attempt the teacher marks EXCUSED
// by hand, whatever the rule says.

/** The longest password a quiz may have, in characters. */
export const MAX_ACCESS_CODE_LENGTH = 40;

/** Whole days after `closedAt`, rounding up: an hour late is one day. */
export function daysLate(closedAt, submittedAt) {
  if (!closedAt || !submittedAt) return 0;
  const ms = submittedAt.getTime() - closedAt.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 86_400_000);
}

/**
 * The percentage taken off an attempt for being `days` late.
 *
 * @param {{ lateWorkEnabled: boolean, latePenaltyPercent: number, lateMaxDays: number|null }} quiz
 * @param {number} days whole days after the closing time (0 = on time)
 * @returns {number} 0–100, rounded to two decimals
 */
export function lateDeductionPercent(quiz, days) {
  if (!quiz?.lateWorkEnabled || days <= 0) return 0;
  const perDay = Number(quiz.latePenaltyPercent) || 0;
  if (perDay <= 0) return 0;
  const capped = quiz.lateMaxDays == null ? days : Math.min(days, quiz.lateMaxDays);
  return Math.min(100, Math.round(perDay * capped * 100) / 100);
}

/**
 * Whether the attempt counts as late at all. It is late when the student **started** after the
 * closing time: an attempt that started on time is worked on within its own clock (the deadline
 * is the closing time at the latest), so when it is handed in is not what makes it late. A
 * student who was let in late is late for every whole day between the closing time and the start.
 * An excused attempt is late in this sense too — it just costs nothing.
 */
export function isLate(quiz, attempt, startedAt = attempt?.startedAt ?? null) {
  if (!quiz?.availableUntil || !startedAt) return false;
  return startedAt.getTime() > quiz.availableUntil.getTime();
}

/**
 * Where a late attempt stands, and what it costs. The teacher's mark wins; otherwise an excused
 * student pays nothing, and everyone else pays the quiz's rule.
 *
 * @returns {{ late: false, mark: null, days: 0, percent: 0 }
 *         | { late: true, mark: 'LATE'|'EXCUSED'|'WAIVED', days: number, percent: number }}
 */
export function lateOutcome(quiz, attempt, startedAt = attempt?.startedAt ?? null) {
  if (!isLate(quiz, attempt, startedAt)) return { late: false, mark: null, days: 0, percent: 0 };
  const days = daysLate(quiz.availableUntil, startedAt);
  const mark = attempt?.lateMark ?? (attempt?.excusedAt ? 'EXCUSED' : 'LATE');
  if (mark !== 'LATE') return { late: true, mark, days, percent: 0 };
  // The teacher's own percentage, when they gave one with an override; otherwise the quiz's rule.
  if (attempt?.lateMarkOverrideAt && attempt?.lateMark === 'LATE') {
    return { late: true, mark, days, percent: Number(attempt.lateDeductionPercent) || 0 };
  }
  return { late: true, mark, days, percent: lateDeductionPercent(quiz, days) };
}

/**
 * The score an attempt counts for: its total less the deduction. A deduction never takes an
 * attempt below zero, and it is never more than the total.
 *
 * @param {number|null} totalScore
 * @param {number} percent 0–100
 * @returns {number|null} null when the attempt has no total yet (e.g. waiting for grading)
 */
export function adjustedScore(totalScore, percent) {
  if (totalScore === null || totalScore === undefined) return null;
  if (!percent) return totalScore;
  return Math.max(0, Math.round(totalScore * (1 - percent / 100) * 100) / 100);
}

/**
 * What a teacher may report to the server about a late attempt. `null` clears the teacher's
 * mark, so the quiz's rule decides again.
 *   EXCUSED  excused: nothing taken off
 *   WAIVED   late, but the teacher took the deduction off for another reason
 *   LATE     late, and the deduction applies (the teacher may give a percentage of their own)
 *   null     no decision of the teacher's: the quiz's rule decides
 * @returns {{ mark: 'LATE'|'EXCUSED'|'WAIVED'|null, percent?: number } | { errors: Record<string, string> }}
 */
export function lateDecision({ mark, percent = null, note = null } = {}) {
  const errors = {};
  if (mark !== null && !['LATE', 'EXCUSED', 'WAIVED'].includes(mark)) errors.mark = 'Choose a decision for this attempt.';
  if (percent !== null && (typeof percent !== 'number' || percent < 0 || percent > 100)) errors.percent = 'Give a percentage between 0 and 100.';
  if (note && note.length > 500) errors.note = 'Keep the note under 500 characters.';
  if (Object.keys(errors).length > 0) return { errors };
  if (mark === 'EXCUSED' || mark === 'WAIVED') return { mark, percent: 0 };
  if (mark === 'LATE') return { mark, percent: percent ?? null };
  return { mark: null };
}

/** "2 days late", "an hour late" — for messages to people. */
export function latenessText(days) {
  if (days <= 0) return 'on time';
  return days === 1 ? '1 day late' : `${days} days late`;
}
