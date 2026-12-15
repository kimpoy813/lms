// "Is there class on this date?" — the schedule-aware guard behind excuse letters.
//
// A student who asks to be excused on a day the class does not meet is not doing anything wrong:
// they simply do not know the schedule by heart (or a holiday was announced after they planned
// the absence). The fix is to check the date against the class's weekly meetings and the school
// calendar before anything is filed — and instead of a blunt refusal, answer with the next real
// class dates so one tap puts the request on the right day.
import { prisma } from '../../db/prisma.js';
import { addDays, atTime, dateKeyToDb, dbToDateKey, weekdayOf } from '../../lib/time.js';

/** Why a date has no class (the first one that applies). */
export const NO_CLASS_REASONS = {
  OUTSIDE_TERM: 'outside the term',
  WEEKEND: 'a weekend',
  NO_MEETING: 'not a meeting day of this class',
  SUSPENDED: 'classes are suspended',
};

const CANCELLING_TYPES = ['HOLIDAY', 'INSTITUTIONAL', 'TEACHER_LEAVE'];

const MEETING_WORDS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The scheduled meetings of one class on one date key (`YYYY-MM-DD`), ignoring cancellations. */
function meetingsOn(cls, day) {
  const weekday = weekdayOf(day);
  return cls.schedules
    .filter((s) => s.dayOfWeek === weekday)
    .map((s) => ({ startTime: s.startTime, endTime: s.endTime, room: s.room ?? cls.room ?? null }));
}

/** Cancellations (holidays, suspensions, teacher leave) that cover this class on this date. */
async function cancellationsOn(cls, day, tz) {
  const start = atTime(day, '00:00', tz);
  const end = atTime(day, '23:59', tz);
  const events = await prisma.calendarEvent.findMany({
    where: {
      type: { in: CANCELLING_TYPES },
      startAt: { lte: end },
      endAt: { gte: start },
      OR: [
        { scope: 'INSTITUTION' },
        { scope: 'CLASS', classId: cls.id },
        { scope: 'CLASSES', affectedClasses: { some: { classId: cls.id } } },
      ],
    },
    select: { title: true, type: true, allDay: true, startAt: true, endAt: true },
    orderBy: { startAt: 'asc' },
    take: 20,
  });
  return events;
}

/**
 * What happens on `day` for this class. The class must carry `schedules` and `semester`.
 *
 * Answers { date, isClassDay, meetings, reason, note, cancellation, nextDates }:
 *   isClassDay    true when at least one meeting stands on that date
 *   reason        why not: OUTSIDE_TERM | WEEKEND | NO_MEETING | SUSPENDED (null when there is class)
 *   nextDates     the next class dates after `day`, so the student can pick the right one
 */
export async function classDayInfo(cls, day, tz) {
  const semesterStart = dbToDateKey(cls.semester.startDate);
  const semesterEnd = dbToDateKey(cls.semester.endDate);
  const info = { date: day, isClassDay: false, meetings: [], reason: null, note: null, cancellation: null, nextDates: [] };

  if (day < semesterStart || day > semesterEnd) {
    info.reason = 'OUTSIDE_TERM';
    info.note = day < semesterStart
      ? `The term starts on ${semesterStart}.`
      : `The term ended on ${semesterEnd}.`;
  } else {
    const meetings = meetingsOn(cls, day);
    if (meetings.length === 0) {
      info.reason = weekdayOf(day) === 0 || weekdayOf(day) === 6 ? 'WEEKEND' : 'NO_MEETING';
      info.note = `This class meets on ${[...new Set(cls.schedules.map((s) => MEETING_WORDS[s.dayOfWeek]))].join(' and ') || 'no day at all yet'}.`;
    } else {
      const cancellations = await cancellationsOn(cls, day, tz);
      if (cancellations.length > 0) {
        info.reason = 'SUSPENDED';
        info.cancellation = { title: cancellations[0].title, type: cancellations[0].type };
        info.note = `Classes are suspended: ${cancellations[0].title}.`;
      } else {
        // A meeting the teacher cancelled by hand counts as no class too — the usual case of
        // "there is no class that day" that no calendar event announces.
        const sessions = await prisma.attendanceSession.findMany({
          where: { classId: cls.id, date: dateKeyToDb(day) },
          select: { status: true },
        });
        if (sessions.length > 0 && sessions.every((s) => s.status === 'CANCELLED')) {
          info.reason = 'SUSPENDED';
          info.cancellation = { title: 'The class meeting was cancelled', type: 'SESSION_CANCELLED' };
          info.note = 'The class meeting on this date was cancelled.';
        } else {
          info.isClassDay = true;
          info.meetings = meetings;
        }
      }
    }
  }

  // The next real class dates, so "there is no class that day" always comes with "come on these days".
  for (let d = addDays(day, 1), guard = 0; guard < 60 && info.nextDates.length < 3; d = addDays(d, 1), guard += 1) {
    if (d < semesterStart || d > semesterEnd) continue;
    if (meetingsOn(cls, d).length === 0) continue;
    if ((await cancellationsOn(cls, d, tz)).length > 0) continue;
    info.nextDates.push(d);
  }
  return info;
}

/** Human sentence for a "no class" answer, ready to show or send. */
export function noClassSentence(info) {
  const where = NO_CLASS_REASONS[info.reason] ?? 'a day with no class';
  return `There is no class on ${info.date} (${where}).`;
}
