import { describe, expect, it } from 'vitest';
import { adjustedScore, daysLate, isLate, lateDecision, lateDeductionPercent, lateOutcome, latenessText } from '../../src/modules/quizzes/lateWork.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const closed = (msAgo) => new Date(Date.now() - msAgo);
const quiz = (over = {}) => ({ availableUntil: closed(2 * DAY + HOUR), lateWorkEnabled: true, latePenaltyPercent: 10, lateMaxDays: null, ...over });
const attempt = (over = {}) => ({ startedAt: closed(HOUR), lateMark: null, excusedAt: null, ...over });

describe('how late an attempt is', () => {
  // Fixed instants, and a little inside each day: a few milliseconds of test scheduling must
  // never move a value across a whole-day boundary.
  const at = (iso) => new Date(iso);
  const closedAt = at('2026-12-01T09:00:00.000Z');

  it('counts whole days, rounding up: an hour late is one day', () => {
    expect(daysLate(closedAt, at('2026-12-01T09:00:00.000Z'))).toBe(0);
    expect(daysLate(closedAt, at('2026-12-01T09:00:00.001Z'))).toBe(1);
    expect(daysLate(closedAt, at('2026-12-01T10:00:00.000Z'))).toBe(1);
    expect(daysLate(closedAt, at('2026-12-02T09:00:00.000Z'))).toBe(1);
    expect(daysLate(closedAt, at('2026-12-02T09:00:00.001Z'))).toBe(2);
    expect(daysLate(closedAt, at('2026-12-06T09:00:00.000Z'))).toBe(5);
    // Handed in before it closed: not late at all.
    expect(daysLate(closedAt, at('2026-12-01T08:00:00.000Z'))).toBe(0);
  });

  it('is measured from when the student started, not from when the attempt closed', () => {
    // One instant for the whole check: taken twice, a millisecond of drift between building the quiz
    // and building the attempt rounds two days up to three and fails at random.
    const now = Date.now();
    const q = { availableUntil: new Date(now - 2 * DAY - HOUR), lateWorkEnabled: true, latePenaltyPercent: 10, lateMaxDays: null };
    // Started before the closing time: on time, however long it stayed open.
    expect(isLate(q, { startedAt: new Date(now - 5 * DAY), submittedAt: new Date(now) })).toBe(false);
    // Started an hour ago, closed two days and an hour ago: late by two whole days.
    expect(daysLate(q.availableUntil, new Date(now - HOUR))).toBe(2);
    // Started after it: late.
    expect(isLate(q, { startedAt: closed(HOUR) })).toBe(true);
    expect(isLate(q, {})).toBe(false);
    expect(isLate({ ...q, availableUntil: null }, { startedAt: new Date() })).toBe(false);
  });
});

describe('the deduction', () => {
  it('is the quiz percentage per day, up to the teacher\'s limit', () => {
    expect(lateDeductionPercent(quiz(), 0)).toBe(0);
    expect(lateDeductionPercent(quiz(), 1)).toBe(10);
    expect(lateDeductionPercent(quiz(), 3)).toBe(30);
    expect(lateDeductionPercent(quiz({ lateMaxDays: 2 }), 9)).toBe(20);
    // Never more than everything.
    expect(lateDeductionPercent(quiz({ latePenaltyPercent: 60, lateMaxDays: 3 }), 9)).toBe(100);
  });

  it('is nothing when the teacher does not count late work', () => {
    expect(lateDeductionPercent(quiz({ lateWorkEnabled: false }), 4)).toBe(0);
    expect(lateDeductionPercent(quiz({ latePenaltyPercent: 0 }), 4)).toBe(0);
  });

  it('never takes a score below zero, and never more than the total', () => {
    expect(adjustedScore(8, 50)).toBe(4);
    expect(adjustedScore(8, 100)).toBe(0);
    expect(adjustedScore(8, 120)).toBe(0);
    expect(adjustedScore(0, 50)).toBe(0);
    expect(adjustedScore(7.35, 10)).toBe(6.62);
    expect(adjustedScore(null, 50)).toBeNull();
  });
});

describe('the mark on an attempt', () => {
  it('is not set for an attempt that started on time', () => {
    const outcome = lateOutcome(quiz(), attempt({ startedAt: closed(5 * DAY) }));
    expect(outcome).toEqual({ late: false, mark: null, days: 0, percent: 0 });
  });

  it('is LATE with the rule\'s deduction, unless the teacher said otherwise', () => {
    // Closed 2 days and an hour before the start: 2 whole days late, 20% off.
    const q = { ...quiz(), availableUntil: new Date('2026-12-01T09:00:00.000Z') };
    const started = { ...attempt(), startedAt: new Date('2026-12-03T08:00:00.000Z') };
    expect(lateOutcome(q, started)).toMatchObject({ late: true, mark: 'LATE', days: 2, percent: 20 });
    expect(lateOutcome(quiz(), attempt())).toMatchObject({ late: true, mark: 'LATE' });
    // Waived and excused pay nothing.
    expect(lateOutcome(quiz(), attempt({ lateMark: 'WAIVED' }))).toMatchObject({ mark: 'WAIVED', percent: 0 });
    expect(lateOutcome(quiz(), attempt({ lateMark: 'EXCUSED' }))).toMatchObject({ mark: 'EXCUSED', percent: 0 });
    // An excused student who has no mark yet (their attempt was made before the excuse) pays nothing.
    expect(lateOutcome(quiz(), attempt({ excusedAt: new Date() }))).toMatchObject({ mark: 'EXCUSED', percent: 0 });
    // The teacher's own percentage with a LATE override.
    expect(lateOutcome(quiz(), attempt({ lateMark: 'LATE', lateMarkOverrideAt: new Date(), lateDeductionPercent: 5 }))).toMatchObject({ mark: 'LATE', percent: 5 });
  });

  it('is nothing at all for a quiz that does not count late work — the attempt is then simply not late', () => {
    const q = quiz({ lateWorkEnabled: false });
    expect(lateOutcome(q, attempt())).toMatchObject({ late: true, mark: 'LATE', percent: 0 });
  });
});

describe('the teacher\'s decision', () => {
  it('takes EXCUSED, WAIVED, LATE and null, and checks the percentage', () => {
    expect(lateDecision({ mark: 'EXCUSED' })).toEqual({ mark: 'EXCUSED', percent: 0 });
    expect(lateDecision({ mark: 'WAIVED' })).toEqual({ mark: 'WAIVED', percent: 0 });
    expect(lateDecision({ mark: 'LATE', percent: 15 })).toEqual({ mark: 'LATE', percent: 15 });
    expect(lateDecision({ mark: 'LATE' })).toEqual({ mark: 'LATE', percent: null });
    expect(lateDecision({ mark: null })).toEqual({ mark: null });
    expect(lateDecision({ mark: 'LATE', percent: 101 }).errors.percent).toMatch(/between 0 and 100/);
    expect(lateDecision({ mark: 'NOPE' }).errors.mark).toMatch(/Choose a decision/);
  });

  it('says how late an attempt was, for people', () => {
    expect(latenessText(0)).toBe('on time');
    expect(latenessText(1)).toBe('1 day late');
    expect(latenessText(4)).toBe('4 days late');
  });
});
