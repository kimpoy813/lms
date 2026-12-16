// One module: chapter-by-chapter reading or full-module "book view".
// Teachers write and edit chapters here; students read them like a textbook and mark chapters as completed.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, BookOpen, BookText, Check, CheckCircle2, ChevronLeft, Circle, ClipboardList, Clock, Download, FilePlus2, FileQuestion, Fullscreen, HelpCircle, Highlighter, Layers, Lock, Maximize2, Minimize2, MoreHorizontal, Pencil, Plus, Printer, RotateCcw, Save, Share2, Shrink, Sparkles, Target, Trash2, Type, Undo2, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext.jsx';
import { AlsoPostToClasses, PostToClassesModal } from '../../components/ClassTargets.jsx';
import HighlightLayer from '../../components/HighlightLayer.jsx';
import LazyEditor from '../../components/LazyEditor.jsx';
import { LearningFeaturesEditor, LearningVisual, QuickCheck } from '../../components/LearningFeatures.jsx';
import ModuleExportMenu, { downloadModuleDocument } from '../../components/ModuleExportMenu.jsx';
import { StatusBadge } from '../../components/Publish.jsx';
import RichText from '../../components/RichText.jsx';
import { toast } from '../../components/toast.jsx';
import { Alert, Badge, Button, Card, cn, ConfirmDialog, EmptyState, Field, IconButton, Input, Menu, MenuItem, Modal, PageLoader, ProgressBar, QueryState, Segmented, Select, Textarea } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { plural, relativeTime } from '../../lib/format.js';
import { DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_COLORS, isHighlightColor } from '../../lib/highlights.js';
import { navigationHandlers, useBookNavigation } from '../../lib/bookNavigation.js';
import { getOfflineLesson, getOfflineModuleBook, isLessonSavedOffline, removeOfflineLesson, saveLessonOffline } from '../../lib/offlineLessons.js';
import { useAction } from '../../lib/query.js';
import AssignmentDialog from './AssignmentDialog.jsx';
import AssignmentDraftDialog from './AssignmentDraftDialog.jsx';
import QuizDialog from './QuizDialog.jsx';
import { LESSON_KINDS } from './Modules.jsx';
import { ResourceDialog, ResourceItem } from './ResourceParts.jsx';
import { useClass } from './useClass.js';

const READER_PREFS_KEY = 'discenda.readerPrefs';
const BOOK_POSITION_END = '__end_of_book__';
const DEFAULT_READER_PREFS = { font: 'serif', size: 'md', focus: false, layout: 'single', highlightColour: DEFAULT_HIGHLIGHT_COLOR };
// A two-page spread needs a landscape screen with room for two readable columns: a laptop, or a
// tablet held sideways. A tablet held upright is narrow enough that two columns would be too thin
// to read, so it keeps a single page even when its width passes the minimum.
const BOOK_SPREAD_MIN_WIDTH = 768;
// A page must also have room downwards. Below this the app's own header, tab bar and bottom
// navigation leave a page box shorter than a lesson paragraph, and the reader spends the whole
// chapter turning pages that hold four lines at a time.
const BOOK_MIN_HEIGHT = 600;
// The narrowest a table column may be squeezed before the table is scrolled instead. Below about this
// a word like "Technology" breaks in half, which reads worse than having to swipe the table across.
const MIN_TABLE_COLUMN_PX = 112;
const BOOK_SPREAD_MIN_RATIO = 1.05;

function bookPositionKey(userId, moduleId) {
  return userId && moduleId ? `discenda.bookPosition.v1.${userId}.${moduleId}` : null;
}

function readBookPosition(userId, moduleId) {
  const key = bookPositionKey(userId, moduleId);
  if (!key || typeof window === 'undefined') return null;
  try {
    return window.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeBookPosition(userId, moduleId, position) {
  const key = bookPositionKey(userId, moduleId);
  if (!key || typeof window === 'undefined') return;
  try {
    if (position) window.localStorage?.setItem(key, position);
    else window.localStorage?.removeItem(key);
  } catch {
    // Reading still works if storage is unavailable or full.
  }
}

function bookPositionPageKey(userId, moduleId) {
  const key = bookPositionKey(userId, moduleId);
  return key ? `${key}.page` : null;
}

function readBookPositionPage(userId, moduleId) {
  const key = bookPositionPageKey(userId, moduleId);
  if (!key || typeof window === 'undefined') return 0;
  try {
    const page = Number.parseInt(window.localStorage?.getItem(key) ?? '0', 10);
    return Number.isFinite(page) && page > 0 ? page : 0;
  } catch {
    return 0;
  }
}

function writeBookPositionPage(userId, moduleId, page) {
  const key = bookPositionPageKey(userId, moduleId);
  if (!key || typeof window === 'undefined') return;
  try {
    if (page > 0) window.localStorage?.setItem(key, String(page));
    else window.localStorage?.removeItem(key);
  } catch {
    // Reading still works if storage is unavailable or full.
  }
}

export function makeBookPageMap(chapters, chapterStarts = [], endStart = null) {
  const sourceChapters = chapters ?? [];
  let previousStart = 0;
  const normalizedStarts = sourceChapters.map((chapter, index) => {
    const fallbackStart = index + 1;
    const measuredStart = Number.isFinite(Number(chapterStarts[index]))
      ? Math.floor(Number(chapterStarts[index]))
      : fallbackStart;
    const start = Math.max(previousStart + 1, measuredStart);
    previousStart = start;
    return start;
  });
  const measuredEnd = Number.isFinite(Number(endStart)) ? Math.floor(Number(endStart)) : 0;
  const endPage = Math.max(previousStart + 1, measuredEnd, sourceChapters.length + 1);
  const firstChapterPage = normalizedStarts[0] ?? endPage;
  const pages = Array.from(
    { length: Math.max(1, firstChapterPage) },
    (_, page) => ({ type: 'cover', page }),
  );

  sourceChapters.forEach((chapter, chapterIndex) => {
    const start = normalizedStarts[chapterIndex];
    const nextStart = normalizedStarts[chapterIndex + 1] ?? endPage;
    for (let page = start; page < nextStart; page += 1) {
      pages.push({ type: 'chapter', chapterId: chapter.id, page: page - start });
    }
  });
  pages.push({ type: 'end' });
  return pages;
}

/**
 * May the reader show the module's Study Coach yet?
 *
 * A teacher previews it on any module: their chapter summaries carry no per-student progress —
 * `completed` and `locked` are only sent to students (backend/src/modules/content/summary.js,
 * lessonSummary) — so asking them the completion question is always false and would hide the very
 * panel they are reviewing. A student gets it once every chapter is complete and unlocked.
 */
export function canShowModuleStudyCoach(canManage, chapters = []) {
  if (canManage) return true;
  return chapters.length > 0 && chapters.every((chapter) => Boolean(chapter.completed) && !chapter.locked);
}

export function bookPageIndexForLocation(pageMap, location) {
  if (location?.type === 'end') return pageMap.length - 1;
  if (location?.type !== 'chapter' && location?.type !== 'cover') return 0;
  let lastMatchingPage = -1;
  for (let index = 0; index < pageMap.length; index += 1) {
    const page = pageMap[index];
    if (page.type !== location.type) continue;
    if (location.type === 'chapter' && page.chapterId !== location.chapterId) continue;
    if ((page.page ?? 0) === (location.page ?? 0)) return index;
    lastMatchingPage = index;
  }
  return lastMatchingPage >= 0 ? lastMatchingPage : 0;
}

function bookLocationForPage(page) {
  if (page?.type === 'chapter') return { type: 'chapter', chapterId: page.chapterId, page: page.page };
  if (page?.type === 'cover') return { type: 'cover', page: page.page ?? 0 };
  return { type: page?.type === 'end' ? 'end' : 'cover', page: 0 };
}

function sameBookLocation(a, b) {
  if (a?.type !== b?.type) return false;
  if (a?.type === 'chapter') return a.chapterId === b.chapterId && a.page === b.page;
  return a?.type !== 'cover' || a.page === b.page;
}

export function initialBookLocation(params, lessons) {
  if (params.get('end') === '1') return { type: 'end' };
  const requestedPage = Number.parseInt(params.get('page') || '1', 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 1 ? requestedPage - 1 : 0;
  const chapterId = params.get('chapter');
  const chapterExists = (lessons ?? []).some((chapter) => chapter.id === chapterId);
  if (!chapterExists) return { type: 'cover', page };
  return { type: 'chapter', chapterId, page };
}

function useReaderPrefs() {
  const [prefs, setPrefs] = useState(() => {
    if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_READER_PREFS;
    try {
      const saved = JSON.parse(window.localStorage.getItem(READER_PREFS_KEY) || '{}');
      return {
        font: saved.font === 'sans' ? 'sans' : 'serif',
        size: ['sm', 'md', 'lg'].includes(saved.size) ? saved.size : 'md',
        focus: Boolean(saved.focus),
        layout: saved.layout === 'two' ? 'two' : 'single',
        highlightColour: isHighlightColor(saved.highlightColour) ? saved.highlightColour : DEFAULT_HIGHLIGHT_COLOR,
      };
    } catch {
      return DEFAULT_READER_PREFS;
    }
  });
  const update = (patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage?.setItem(READER_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };
  return [prefs, update];
}

// CSS multi-column layout only draws the facing page of a spread when both columns fit inside the
// content box. Browsers lay the flow out at a fractional width (a scaled Windows display or a page
// zoom gives 837.89px, not 838px) while `clientWidth` reports a rounded number. Rounding the column
// width with that rounded number makes `2 × column + gap` wider than the flow, so the browser fits
// only one column and the right page of every spread stays empty. Measure the fractional width,
// round the column down, and let the browser confirm that it really made two columns.
function bookColumnMetrics(flow, layout, rootFontSize) {
  const gap = layout === 'two' ? rootFontSize : rootFontSize * 1.5;
  flow.style.columnGap = `${gap}px`;
  flow.style.webkitColumnGap = `${gap}px`;
  const bounds = flow.getBoundingClientRect?.();
  const layoutWidth = bounds?.width > 0 ? bounds.width : flow.clientWidth;
  if (layout !== 'two') {
    const wholeWidth = Math.floor(layoutWidth);
    return { gap, columnWidth: wholeWidth };
  }

  let columnWidth = Math.floor((layoutWidth - gap) / 2);
  // A border or a scrollbar can still take the last fraction of a pixel. Shrink only until both
  // columns fit: at most a pixel or two, and only when the browser reports real geometry.
  for (let attempt = 0; attempt < 8 && columnWidth > 1; attempt += 1) {
    applyBookColumnWidth(flow, columnWidth);
    const columns = bookColumnCount(flow, columnWidth + gap);
    if (columns === null || columns >= 2) break;
    columnWidth -= Math.max(1, Math.ceil((columnWidth + gap) * 2 - layoutWidth));
  }
  return { gap, columnWidth };
}

/**
 * Whether a squeezed table really fits the room it was given.
 *
 * Three things have to be true at once, and each of them was a way for the reader to lose columns:
 *
 *  - the squeezed table is no wider than its column (`fittedWidth`) — a table that comes back wider
 *    than the column while labelled fitted is clipped, and its far columns cannot be reached at all;
 *  - it has no horizontal overflow left (`overflowed`), which is the same thing stated by the
 *    browser rather than by our own arithmetic;
 *  - squeezing did not take a column below a readable measure. A table can always be forced into a
 *    column by breaking words in half ("Generatio n", "Transisto rs"): that passes the first two
 *    tests and is still the wrong answer — the reader should scroll a readable table instead.
 *
 * The readable measure is MIN_TABLE_COLUMN_PX per column, in screen pixels — the same measure at
 * every text size and on every screen, so the answer does not depend on how small the reader has
 * made the type. (A smaller text size must not licence narrower columns: the words do not get shorter
 * with the type, and a column of 105px still splits "Technology" in half.)
 */
export function tableFitsItsColumn({ available, fittedWidth, overflowed, columns, columnWidths = [] }) {
  if (!(available > 0)) return false;
  const slack = 1;
  // The narrowest column the squeeze actually produced, measured on screen where the words are. The
  // reader's text size scales the table, so this is what decides whether a column still holds a word —
  // not the room the layout thinks it has.
  const narrowest = columnWidths.length
    ? Math.min(...columnWidths)
    : fittedWidth / Math.max(1, columns);
  return fittedWidth <= available + slack       // the squeezed table is not wider than its column
    && overflowed <= available + slack          // and the browser agrees it has no overflow left
    && narrowest >= MIN_TABLE_COLUMN_PX - slack; // and no column was broken in half to get there
}

/**
 * Decide, per table, whether its wrapper is a scroller.
 *
 * The answer is taken from the table itself: a fitted table is one whose columns were squeezed to the
 * page column and which therefore has nothing left over, and any wide table scrolls inside its own
 * wrapper. A fitted wrapper clips — that is what makes the columns squeeze instead of overflowing — so
 * calling a table fitted while it is still wider than its column is not cosmetic: the columns past the
 * edge become unreachable, with no scrollbar and no scroll gesture. That is exactly what used to happen
 * on a phone in single-page reading (a 594px table reported "fits" in a 317px column) because the
 * decision was `min cell width × columns`, which summed the floors of columns the table had already
 * made narrower than its longest word.
 *
 * So the test is the real one: give the table the room its column has, and fit it only if it really
 * gives up its surplus. Anything else keeps its own width and scrolls. The wrapper claims to be a
 * scrollable region only while it really has something to scroll, and it says by how much, so the
 * reader is told there is more table to see.
 *
 * Returns true when anything changed, so the caller can measure the page again.
 */
function fitBookTables(flow) {
  let changed = false;
  for (const wrapper of flow.querySelectorAll('.rich-table-scroll, .tableWrapper')) {
    const table = wrapper.querySelector('table');
    if (!table) continue;
    const wasFitted = wrapper.classList.contains('book-table-fits');
    wrapper.classList.remove('book-table-fits', 'book-table-wide');
    const available = wrapper.clientWidth;
    // With the fitting rules off the table is at its natural width: this is how much room it wants
    // before anything is squeezed, and how far the reader would have to scroll to see it all.
    const natural = table.getBoundingClientRect().width;
    if (!(available > 0) || !(natural > 0)) {
      // Nothing to decide on: put back what was there rather than leave the wrapper unclassed.
      if (wasFitted) wrapper.classList.add('book-table-fits');
      continue;
    }
    // Squeeze the table to its column and see what that really costs: it fits only if it is no wider
    // than its column afterwards and no column was squeezed below a readable measure. The readable
    // measure is a design constant in screen pixels, not the cell's own minimum — a fitted cell is
    // asked to give its minimum up, so read there it would say the design allows a column of nothing.
    const rowCells = table.querySelector('tr') ? [...table.querySelector('tr').children] : [];
    wrapper.classList.add('book-table-fits');
    // Reading a cell's width forces the browser to lay the fitted table out, so the widths below are
    // the ones this squeeze really produces rather than a guess.
    const columnWidths = rowCells.map((cell) => cell.getBoundingClientRect().width);
    // Measured while the fit is in place and before anything else is asked: `available` is in layout
    // space (the text size setting scales it) and the cells are on screen, which is the measure that
    // matters for whether a word still fits.
    const fittedWidth = table.getBoundingClientRect().width;
    const fits = tableFitsItsColumn({
      available,
      fittedWidth,
      overflowed: wrapper.scrollWidth,
      columns: Math.max(1, rowCells.length),
      columnWidths,
    });
    if (!fits) wrapper.classList.remove('book-table-fits');
    const scrollable = !fits;
    const wasScrollable = wrapper.dataset.scrollable === 'true';
    const wasClassed = wrapper.classList.contains('book-table-fits') || wrapper.classList.contains('book-table-wide');
    wrapper.classList.toggle('book-table-wide', scrollable);
    wrapper.classList.toggle('book-table-fits', fits);
    // Already decided, and decided the same way: nothing to say.
    if (wasScrollable === scrollable && wasClassed) continue;
    wrapper.dataset.scrollable = scrollable ? 'true' : 'false';
    if (scrollable) {
      wrapper.setAttribute('role', 'region');
      wrapper.setAttribute('tabindex', '0');
      wrapper.setAttribute('aria-label', wrapper.dataset.tableLabel
        ? `Scrollable table: ${wrapper.dataset.tableLabel}`
        : 'Scrollable table. Scroll horizontally to view all columns.');
    } else {
      wrapper.removeAttribute('role');
      wrapper.removeAttribute('tabindex');
      wrapper.removeAttribute('aria-label');
    }
    changed = true;
  }
  return changed;
}

function applyBookColumnWidth(flow, columnWidth) {
  flow.style.columnWidth = `${columnWidth}px`;
  flow.style.webkitColumnWidth = `${columnWidth}px`;
}

// How many page columns the flow currently draws, or null when the environment reports no
// geometry (a test DOM, or a page that is not laid out yet).
function bookColumnCount(flow, stride) {
  if (!(stride > 0)) return null;
  const bounds = flow.getBoundingClientRect?.();
  if (!bounds || !(bounds.width > 0)) return null;
  const offsets = new Set();
  let measured = false;
  for (const element of flow.querySelectorAll('[data-book-page]')) {
    const rect = element.getBoundingClientRect?.();
    if (!rect || !(rect.width > 0)) continue;
    measured = true;
    offsets.add(Math.round((rect.left - bounds.left + (flow.scrollLeft || 0)) / stride));
  }
  return measured ? offsets.size : null;
}

/**
 * Whether the paginated book is offered at all.
 *
 * Book reading lays the text out in measured page columns inside a fixed-height box: it is a page, not
 * a scroll, so a whole page has to be on screen at once. A phone cannot give it that room — its width
 * is under one readable column, and its height, once the app's header, tab bar and bottom navigation
 * are taken, leaves a page box of a few hundred pixels that a lesson overflows. So a phone reads the
 * same lessons in the Chapter view, which scrolls naturally and never has to cut a lesson to fit.
 * This is the question of whether to paint a book at all; `canShowBookSpread` below is one page or two.
 */
export function canReadAsBook(width, height) {
  if (!(width >= BOOK_SPREAD_MIN_WIDTH)) return false;
  return !(height > 0) || height >= BOOK_MIN_HEIGHT;
}

export function canShowBookSpread(width, height) {
  // A spread is two pages, so it can never be offered where a single page is not.
  if (!canReadAsBook(width, height)) return false;
  return !(height > 0) || width >= height * BOOK_SPREAD_MIN_RATIO;
}

/**
 * A measured answer about the viewport, kept up to date as the window changes: the book is offered on
 * a screen with room for a page, and two pages are offered where the screen is also wide enough for a
 * spread. Both are read from the same measurement so they can never disagree.
 */
function useBookViewport() {
  const measure = () => (typeof window === 'undefined'
    ? { book: false, spread: false }
    : {
      book: canReadAsBook(window.innerWidth, window.innerHeight),
      spread: canShowBookSpread(window.innerWidth, window.innerHeight),
    });
  const [viewport, setViewport] = useState(measure);

  useEffect(() => {
    const updateViewport = () => setViewport(measure());
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    updateViewport();
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
    };
  }, []);

  return viewport;
}

function bookTextClasses(prefs) {
  return cn(
    'rich-book mx-auto',
    prefs.font === 'serif' && 'rich-book-serif',
    prefs.size === 'sm' ? 'rich-book-sm' : prefs.size === 'lg' ? 'rich-book-lg' : '',
  );
}

function formatDuration(minutes) {
  const m = Number(minutes) || 0;
  if (m <= 0) return null;
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function useReadingHighlights({ cls }) {
  const queryClient = useQueryClient();
  // A lesson is drawn from two queries — the module book and the single lesson — so both are
  // refreshed, otherwise a mark made in chapter view would not appear until the page was reloaded.
  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['class', cls.id] });
    queryClient.invalidateQueries({ queryKey: ['highlights'] });
  }, [cls.id, queryClient]);

  const add = useAction(({ lessonId, quote, context, colour }) => api.post('/highlights', { lessonId, quote, context, colour }), {
    success: 'Highlighted.',
    onSuccess: refresh,
  });
  const edit = useAction(({ id, note, colour: next }) => api.patch(`/highlights/${id}`, {
    note: note?.trim() ? note.trim() : null,
    ...(isHighlightColor(next) ? { colour: next } : {}),
  }), {
    onSuccess: () => {
      toast.success('Highlight saved.');
      refresh();
    },
  });
  const remove = useAction((id) => api.delete(`/highlights/${id}`), {
    success: 'Highlight removed.',
    onSuccess: refresh,
  });
  const noteDialog = useRef(null);

  return {
    noteDialogRef: noteDialog,
    noteMutation: edit,
    actions: {
      onHighlight: (lessonId) => ({ quote, context, colour: selected }) => add.mutate({ lessonId, quote, context, colour: selected }),
      onNote: ({ id, note, colour: next }) => noteDialog.current?.({ id, note, colour: next }),
      onRecolour: ({ id, note, colour }) => edit.mutate({ id, note, colour }),
      onRemove: (id) => remove.mutate(id),
    },
  };
}

/** The note dialog shared by both readers. */
function HighlightNoteDialog({ dialogRef, mutation }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [colour, setColour] = useState(DEFAULT_HIGHLIGHT_COLOR);
  const [target, setTarget] = useState(null);
  useEffect(() => {
    dialogRef.current = ({ id, note: current, colour: next }) => {
      setTarget(id);
      setNote(current ?? '');
      setColour(isHighlightColor(next) ? next : DEFAULT_HIGHLIGHT_COLOR);
      setOpen(true);
    };
    return () => { dialogRef.current = null; };
  }, [dialogRef]);
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Note on this highlight" footer={(
      <>
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <Button
          loading={mutation.isPending}
          onClick={() => mutation.mutate({ id: target, note, colour }, { onSuccess: () => setOpen(false) })}
        >
          Save note
        </Button>
      </>
    )}>
      <div className="grid gap-3">
        <Field label="Your note" hint="Only you can see your highlights and notes.">
          <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} maxLength={500} placeholder="What do you want to remember about these words?" />
        </Field>
        <div className="reading-colour-picker" role="group" aria-label="Highlight colour">
          {HIGHLIGHT_COLORS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="reading-colour-swatch"
              data-colour={option.value}
              aria-pressed={colour === option.value}
              aria-label={`${option.label} highlighter`}
              onClick={() => setColour(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/**
 * The note dialog for a whole module. Every chapter asks this one to open, so a book with many
 * chapters still has a single dialog.
 */
function ModuleNoteDialog({ cls, onOpen }) {
  const queryClient = useQueryClient();
  const [request, setRequest] = useState(null);
  useEffect(() => {
    onOpen(() => (payload) => setRequest(payload ?? null));
    return () => onOpen(null);
  }, [onOpen]);
  const mutation = useAction(
    ({ id, note, colour: next }) => api.patch(`/highlights/${id}`, {
      note: note?.trim() ? note.trim() : null,
      ...(isHighlightColor(next) ? { colour: next } : {}),
    }),
    {
      onSuccess: () => {
        toast.success('Highlight saved.');
        queryClient.invalidateQueries({ queryKey: ['class', cls.id] });
        queryClient.invalidateQueries({ queryKey: ['highlights'] });
      },
    },
  );
  const dialogRef = useRef(null);
  useEffect(() => {
    if (request) dialogRef.current?.({ id: request.id, note: request.note, colour: request.colour });
  }, [request]);
  return <HighlightNoteDialog dialogRef={dialogRef} mutation={mutation} />;
}

/**
 * Lesson text with its highlights painted in, and a "Highlight" action when the reader selects words.
 * The marks live inside the rendered text, so printing and the book's page columns see them too.
 */
function HighlightableText({ html, className, highlights, colour, canHighlight = true, onHighlight, onNote, onRecolour, onRemove, empty, lessonTitle }) {
  // A state ref, not a plain one: the marks are drawn only once the lesson text is really in the page.
  const [rootEl, setRootEl] = useState(null);
  const [painted, setPainted] = useState([]);
  // A stable callback: the layer repaints whenever its props change, so a new function every render
  // would repaint for ever.
  const reportPainted = useCallback((ids) => {
    setPainted((current) => (current.length === ids.length && current.every((id, index) => id === ids[index]) ? current : ids));
  }, []);
  const highlightList = highlights ?? [];
  return (
    <>
      {/* The marks are painted inside the lesson text itself: the book measures every child of a
          page, so an extra wrapper would change where the pages break. */}
      <RichText
        ref={setRootEl}
        html={html}
        className={className}
        empty={empty}
        data-lesson-text={lessonTitle ?? ''}
      />
      {rootEl && (
        <HighlightLayer
          rootEl={rootEl}
          highlights={highlightList}
          colour={colour}
          canHighlight={canHighlight}
          onHighlight={onHighlight}
          onNote={onNote}
          onRecolour={onRecolour}
          onRemove={onRemove}
          onPainted={reportPainted}
          enabled={Boolean(html?.trim())}
        />
      )}
      {/* The list is what makes a mark findable again: on a long chapter a colour alone is not. */}
      {canHighlight && (
        <LessonHighlights
          highlights={highlightList}
          painted={painted}
          onJump={(highlight) => rootEl?.querySelector(`mark[data-reading-highlight="${highlight.id}"]`)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })}
          onRemove={(highlight) => onRemove?.(highlight.id)}
        />
      )}
    </>
  );
}

/**
 * Everything one lesson's highlights need: the list with its colours, the actions that change it, and
 * (when the caller has no dialog of its own) the note dialog. A highlight keeps the colour it was made
 * with; the reading settings choose the colour of the next one.
 */
function ChapterHighlighting({ cls, lessonId, highlights, prefs, canHighlight = true, onAskForNote, children }) {
  const store = useReadingHighlights({ cls });
  const colour = isHighlightColor(prefs.highlightColour) ? prefs.highlightColour : DEFAULT_HIGHLIGHT_COLOR;
  const coloured = useMemo(
    () => (highlights ?? []).map((highlight) => ({ ...highlight, colour: isHighlightColor(highlight.colour) ? highlight.colour : colour })),
    [highlights, colour],
  );
  // A long book draws many chapters, so only one dialog is used: the reader hands this chapter its
  // own opener rather than every chapter drawing a modal of its own.
  useEffect(() => {
    onAskForNote?.(store.noteDialogRef.current);
    return () => onAskForNote?.(null);
  }, [onAskForNote, store.noteDialogRef]);

  return (
    <>
      {children({
        highlights: coloured,
        colour,
        canHighlight,
        onHighlight: store.actions.onHighlight(lessonId),
        onNote: store.actions.onNote,
        onRecolour: store.actions.onRecolour,
        onRemove: store.actions.onRemove,
      })}
      {!onAskForNote && <HighlightNoteDialog dialogRef={store.noteDialogRef} mutation={store.noteMutation} />}
    </>
  );
}

/**
 * The words this reader marked in one lesson, in reading order. A highlight whose words have been
 * edited out of the lesson no longer appears in the text, so the list names it rather than losing it
 * silently.
 */
function LessonHighlights({ highlights, painted = [], onJump, onRemove }) {
  if (!highlights?.length) return null;
  const found = new Set(painted);
  return (
    <section className="reading-highlight-list no-print" aria-label="Your highlights">
      <div className="reading-highlight-list-head">
        <p className="reading-setting-title">
          <Highlighter className="mr-1 inline size-3.5 text-brand" aria-hidden="true" />
          Your highlights <span className="font-normal text-faint">({highlights.length})</span>
        </p>
        <span className="reading-setting-hint">Private to you — your teacher cannot see them</span>
      </div>
      <ul>
        {highlights.map((highlight) => {
          const inText = found.has(highlight.id);
          return (
          <li key={highlight.id} className="reading-highlight-list-item" data-missing={inText ? undefined : 'true'}>
            <button
              type="button"
              className="reading-highlight-list-jump"
              data-colour={isHighlightColor(highlight.colour) ? highlight.colour : undefined}
              onClick={() => onJump?.(highlight)}
              disabled={!inText}
              title={inText
                ? (highlight.note ? `Note: ${highlight.note}` : 'Go to these words')
                : 'These words are no longer in this lesson'}
            >
              <span className="reading-highlight-list-quote">“{highlight.quote}”</span>
              {highlight.note && <span className="reading-highlight-list-note">{highlight.note}</span>}
              {!inText && <span className="reading-highlight-list-missing">No longer in this lesson</span>}
            </button>
            <button type="button" className="reading-highlight-list-remove" onClick={() => onRemove?.(highlight)} aria-label={`Remove highlight “${highlight.quote}”`}>
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </li>
          );
        })}
      </ul>
    </section>
  );
}

const READER_SIZES = [
  { value: 'sm', label: 'A−', name: 'Smaller text', className: 'text-xs' },
  { value: 'md', label: 'A', name: 'Default text size', className: 'text-sm' },
  { value: 'lg', label: 'A+', name: 'Larger text', className: 'text-base' },
];

/** The three text sizes, drawn as one control so the size on screen is obvious at a glance. */
function ReaderSizeScale({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Text size" className="inline-flex w-full max-w-full items-center justify-center rounded-lg border border-line bg-raised p-0.5 sm:justify-start">
      {READER_SIZES.map((size) => {
        const active = value === size.value;
        return (
          <button
            key={size.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-pressed={active}
            aria-label={size.name}
            title={size.name}
            onClick={() => onChange(size.value)}
            className={cn(
              'min-w-9 flex-1 rounded-md px-2 py-1 font-semibold transition-colors sm:flex-none',
              size.className,
              active ? 'bg-surface text-brand shadow-sm' : 'text-soft hover:text-ink',
            )}
          >
            {size.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One named setting: its label, its control, and — where it needs one — a line of explanation.
 *
 * The label sits above its control inside a bordered field, so a setting reads as one small unit with
 * its name attached, rather than a heading that has to be matched to a control somewhere below it.
 * Each field is two rows — a label row and a control row — and all of them stretch to the tallest
 * control in the panel, so the labels line up with each other and so do the controls.
 */
function SettingField({ label, hint, note, children, className, labelClassName }) {
  return (
    // A plain group, not a label: the field holds a group of choices, and a label around them would
    // make a stray click on the field's name change a setting.
    <div className={cn('reading-field', className)} role="group" aria-label={label}>
      <span className={cn('reading-field-label', labelClassName)}>
        <span className="reading-field-name">{label}</span>
        {hint && <span className="reading-field-hint" title={hint}>{hint}</span>}
      </span>
      <div className="reading-field-control">{children}</div>
      {note && <span className="reading-field-note">{note}</span>}
    </div>
  );
}

/**
 * The reading settings: typeface, text size, page layout, highlighter colour, focus and full screen.
 * Every choice is applied at once and kept for this reader on this device.
 *
 * Laid out as a strip of small fields rather than a form: opening it costs a row or two, not a page.
 */
export function ReaderSettings({ prefs, onChange, isFullscreen, onToggleFullscreen, showBookLayout = false, showBookSpread = false, canHighlight = true }) {
  return (
    <div className="reading-settings" role="group" aria-label="Reading display options">
      <div className="reading-settings-row">
        <SettingField label="Typeface" className="reading-field--paired">
          <Segmented
            size="sm"
            label="Typeface"
            value={prefs.font}
            onChange={(font) => onChange({ font })}
            options={[
              { value: 'serif', label: 'Serif', title: 'A book typeface with serifs' },
              { value: 'sans', label: 'Sans', title: 'A clean typeface without serifs' },
            ]}
          />
        </SettingField>

        <SettingField label="Text size" className="reading-field--paired">
          <ReaderSizeScale value={prefs.size} onChange={(size) => onChange({ size })} />
        </SettingField>

        {/* A phone shows one page at a time whatever is stored, so the choice is only offered where a
            spread is possible. */}
        {showBookLayout && (
          <SettingField
            label="Pages"
            className="reading-field--spread"
            labelClassName="justify-between"
            note={showBookSpread ? undefined : 'Needs a landscape screen'}
          >
            <Segmented
              size="sm"
              label="Book page layout"
              // While a spread is not possible, the selected option must describe what is on screen.
              // The stored preference is untouched, so the spread returns when the screen allows it.
              value={showBookSpread ? prefs.layout : 'single'}
              onChange={(layout) => onChange({ layout })}
              options={[
                { value: 'single', label: 'Single page', title: 'Show one page at a time' },
                {
                  value: 'two',
                  label: 'Two pages',
                  title: showBookSpread
                    ? 'Show two pages side by side, like an open book'
                    : 'A two-page spread needs a landscape screen: turn the tablet sideways or use a laptop',
                  disabled: !showBookSpread,
                },
              ]}
            />
          </SettingField>
        )}

        {canHighlight && (
          <SettingField label="Highlighter" note="Only you see these">
            <div className="reading-colour-picker" role="group" aria-label="Highlighter colour">
              {HIGHLIGHT_COLORS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-colour={option.value}
                  className="reading-colour-swatch"
                  aria-pressed={(prefs.highlightColour ?? DEFAULT_HIGHLIGHT_COLOR) === option.value}
                  aria-label={`${option.label} highlighter`}
                  title={`${option.label} highlighter`}
                  onClick={() => onChange({ highlightColour: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingField>
        )}
      </div>

      <div className="reading-settings-actions">
        <Button
          variant={prefs.focus ? 'soft' : 'secondary'}
          size="sm"
          icon={prefs.focus ? Minimize2 : Maximize2}
          aria-pressed={prefs.focus}
          onClick={() => onChange({ focus: !prefs.focus })}
          title="Hide the contents list and the outer page, for distraction-free reading"
        >
          {prefs.focus ? 'Leave focus mode' : 'Focus mode'}
        </Button>
        <Button
          variant={isFullscreen ? 'soft' : 'secondary'}
          size="sm"
          icon={isFullscreen ? Shrink : Fullscreen}
          aria-pressed={isFullscreen}
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Exit full screen (or press Escape)' : 'Read in full screen'}
        >
          {isFullscreen ? 'Exit full screen' : 'Full screen'}
        </Button>
      </div>
    </div>
  );
}

export default function ModuleView() {
  const { user } = useAuth();
  const { cls, canManage, base } = useClass();
  const { moduleId } = useParams();
  const [params, setParams] = useSearchParams();
  const [prefs, updatePrefs] = useReaderPrefs();
  // The reading settings' button stays where it is and the panel opens under it; the two are
  // siblings rather than a <details>, so opening the panel cannot move the button.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsPanelId = `reading-settings-${moduleId}`;
  const bookViewport = useBookViewport();
  const canShowSpread = bookViewport.spread;
  // A phone reads in the Chapter view: the paginated book needs room for a page, and a phone has none
  // to give once its own navigation and reader controls are on screen (see canReadAsBook). A link that
  // asks for the book on a phone is honoured by not breaking the lesson: it reads as chapters.
  const bookOffered = bookViewport.book;
  const readerRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const query = useQuery({ queryKey: ['class', cls.id, 'modules', moduleId], queryFn: () => api.get(`/modules/${moduleId}`) });
  const creating = canManage && params.get('new') === '1';
  const viewMode = !creating && bookOffered && params.get('view') === 'book' ? 'book' : 'chapter';
  const immersiveBook = viewMode === 'book' && (isFullscreen || prefs.focus);
  const lessonId = params.get('lesson');
  const offlineFallback = lessonId ? getOfflineLesson(user?.id, lessonId) : getOfflineModuleBook(user?.id, moduleId);
  const effectiveQuery = query.isError && query.error?.code === 'NETWORK' && offlineFallback?.mod?.id === moduleId
    ? { ...query, isError: false, isSuccess: true, data: offlineFallback.mod }
    : query;

  useEffect(() => {
    const syncFullscreen = () => {
      const current = document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
      setIsFullscreen(current === readerRef.current);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  useEffect(() => {
    if (!immersiveBook) return undefined;
    const html = document.documentElement;
    const body = document.body;
    const previousHtmlOverflow = html.style.overflow;
    const previousBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = previousHtmlOverflow;
      body.style.overflow = previousBodyOverflow;
    };
  }, [immersiveBook]);

  const toggleFullscreen = async () => {
    const reader = readerRef.current;
    if (!reader) return;
    const current = document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
    const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
    const request = reader.requestFullscreen ?? reader.webkitRequestFullscreen;
    try {
      if (current === reader) {
        if (exit) await exit.call(document);
        return;
      }
      if (current && exit) await exit.call(document);
      if (!request) {
        updatePrefs({ focus: true });
        toast.info('This browser does not support full screen for lessons. Focus mode has been enabled instead.');
        return;
      }
      await request.call(reader);
    } catch {
      updatePrefs({ focus: true });
      toast.info('The browser could not open full screen. Focus mode has been enabled instead.');
    }
  };

  // In chapter view, automatically open the first unfinished unlocked chapter (unless already in book view).
  useEffect(() => {
    if (!effectiveQuery.data || viewMode === 'book' || lessonId || creating) return;
    const lessons = effectiveQuery.data.lessons;
    const first = (canManage ? lessons[0] : lessons.find((l) => !l.completed && !l.locked) ?? lessons.find((l) => !l.locked));
    if (first) setParams({ lesson: first.id }, { replace: true });
  }, [effectiveQuery.data, viewMode, lessonId, creating, canManage, setParams]);

  const switchView = (next, mod) => {
    const currentChapterId = lessonId ?? params.get('chapter');
    if (next === 'book') {
      setParams({ view: 'book', ...(currentChapterId ? { chapter: currentChapterId } : {}) });
      return;
    }
    const targetLesson = currentChapterId
      || (canManage ? mod.lessons[0]?.id : (mod.lessons.find((l) => !l.completed && !l.locked) ?? mod.lessons.find((l) => !l.locked))?.id);
    setParams(targetLesson ? { lesson: targetLesson } : {});
  };

  return (
    <QueryState query={effectiveQuery}>
      {(mod) => (
        <div
          ref={readerRef}
          data-module-reader
          data-reader-immersive={immersiveBook ? 'true' : undefined}
          className={cn('min-w-0', isFullscreen && !immersiveBook && 'min-h-dvh overflow-y-auto bg-canvas p-3 sm:p-6')}
        >
          {immersiveBook ? (
            <header className="no-print book-immersive-toolbar" data-testid="book-immersive-toolbar">
              <div className="book-immersive-toolbar-heading">
                <Link to={`${base}/modules`} aria-label="Back to all lessons" className="book-immersive-back">
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  <span>All lessons</span>
                </Link>
                <span className="book-immersive-divider" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-brand">Immersive reading</p>
                  <h2 className="line-clamp-1 text-sm font-semibold text-ink sm:text-base">{mod.title}</h2>
                </div>
                {canManage && <StatusBadge status={mod.status} publishAt={mod.publishAt} />}
              </div>
              {!creating && mod.lessons.length > 0 && (canManage || !mod.locked) && (
                <>
                  {bookOffered && (
                    <Segmented
                      label="Module reading mode"
                      value={viewMode}
                      onChange={(next) => switchView(next, mod)}
                      className="book-immersive-mode"
                      options={[
                        { value: 'chapter', label: 'Chapter view', icon: BookText },
                        { value: 'book', label: 'Read as book', icon: BookOpen },
                      ]}
                    />
                  )}
                  <button
                    type="button"
                    className={cn('book-reader-settings-toggle', settingsOpen && 'is-open')}
                    data-testid="book-reader-settings-toggle"
                    aria-expanded={settingsOpen}
                    aria-controls={settingsPanelId}
                    onClick={() => setSettingsOpen((open) => !open)}
                    title="Reading settings"
                  >
                    <Type className="size-4" aria-hidden="true" />
                    <span>Reading settings</span>
                  </button>
                  {settingsOpen && (
                    <div
                      className="book-reader-settings-panel"
                      id={settingsPanelId}
                      data-testid="book-reader-settings-panel"
                      aria-label="Reading settings"
                      role="group"
                    >
                      {viewMode === 'book' && (
                        <div className="reading-setting-select">
                          <label htmlFor={`book-chapter-jump-${mod.id}`} className="reading-field-label">
                            <span className="reading-field-name">Jump to chapter</span>
                          </label>
                          <Select
                            id={`book-chapter-jump-${mod.id}`}
                            className="reading-select"
                            aria-label="Jump to chapter"
                            value={params.get('chapter') ?? ''}
                            onChange={(event) => setParams({ view: 'book', chapter: event.target.value })}
                          >
                            <option value="">Start of the module</option>
                            {mod.lessons.map((chapter) => (
                              <option key={chapter.id} value={chapter.id}>
                                Ch. {chapter.chapterNumber}: {chapter.title}
                              </option>
                            ))}
                          </Select>
                        </div>
                      )}
                      <ReaderSettings
                        prefs={prefs}
                        onChange={updatePrefs}
                        isFullscreen={isFullscreen}
                        onToggleFullscreen={toggleFullscreen}
                        showBookLayout={viewMode === 'book'}
                        showBookSpread={canShowSpread}
                      />
                    </div>
                  )}
                </>
              )}
            </header>
          ) : (
            <div className="no-print mb-4 space-y-3" data-reader-toolbar>
              <div className="flex min-w-0 items-center gap-2.5">
                <Link to={`${base}/modules`} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-soft hover:text-brand sm:text-sm"><ChevronLeft className="size-4" aria-hidden="true" />All lessons</Link>
                <span className="shrink-0 text-line-strong" aria-hidden="true">/</span>
                <h2 className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-ink sm:truncate sm:text-lg">{mod.title}</h2>
                {canManage && <span className="shrink-0"><StatusBadge status={mod.status} publishAt={mod.publishAt} /></span>}
                {canManage && !creating && (
                  <ModuleExportMenu
                    className="shrink-0"
                    onExport={(format) => downloadModuleDocument({ path: `/modules/${mod.id}/export`, format, title: mod.title })}
                    title="Download this module as PDF or Word"
                  />
                )}
              </div>
              {!creating && mod.lessons.length > 0 && (canManage || !mod.locked) && (
                <div className="grid gap-2.5 border-b border-line pb-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                  {bookOffered && (
                    <Segmented
                      label="Module reading mode"
                      value={viewMode}
                      onChange={(next) => switchView(next, mod)}
                      className="w-full sm:w-auto"
                      options={[
                        { value: 'chapter', label: 'Chapter view', icon: BookText },
                        { value: 'book', label: 'Read as book', icon: BookOpen },
                      ]}
                    />
                  )}
                  <button
                    type="button"
                    className={cn('book-reader-settings-toggle', settingsOpen && 'is-open')}
                    data-testid="book-reader-settings-toggle"
                    aria-expanded={settingsOpen}
                    aria-controls={settingsPanelId}
                    onClick={() => setSettingsOpen((open) => !open)}
                    title="Reading settings"
                  >
                    <Type className="size-4" aria-hidden="true" />
                    <span>Settings</span>
                    <span className="reading-settings-summary-hint">{prefs.size === 'sm' ? 'A−' : prefs.size === 'lg' ? 'A+' : 'A'} · {prefs.font === 'serif' ? 'Serif' : 'Sans'}{prefs.focus ? ' · Focus' : ''}</span>
                  </button>
                </div>
              )}
              {/* The panel is a sibling of the toolbar row, so opening it adds a row under the
                  toolbar without moving the button that opened it. */}
              {settingsOpen && !creating && mod.lessons.length > 0 && (canManage || !mod.locked) && (
                <div
                  className="book-reader-settings-panel no-print"
                  id={settingsPanelId}
                  data-testid="book-reader-settings-panel"
                  aria-label="Reading settings"
                  role="group"
                >
                  <ReaderSettings
                    prefs={prefs}
                    onChange={updatePrefs}
                    isFullscreen={isFullscreen}
                    onToggleFullscreen={toggleFullscreen}
                    showBookLayout={viewMode === 'book'}
                    showBookSpread={canShowSpread}
                  />
                </div>
              )}
            </div>
          )}
          {!canManage && mod.locked ? (
            <Card><EmptyState icon={Lock} title="This module is locked" description={mod.lockedReason} action={<Button to={`${base}/modules`}>Back to lessons</Button>} /></Card>
          ) : viewMode === 'book' && mod.lessons.length > 0 ? (
            <BookReader key={mod.id} modSummary={mod} prefs={prefs} immersive={immersiveBook} canShowSpread={canShowSpread} />
          ) : (
            <div className={cn('grid grid-cols-1 gap-5', prefs.focus ? 'mx-auto max-w-4xl' : 'lg:grid-cols-[18rem_minmax(0,1fr)]')}>
              <LessonList mod={mod} activeId={creating ? null : lessonId} focus={prefs.focus} />
              <div className="min-w-0">
                {creating ? <LessonEditor mod={mod} onDone={(saved) => setParams(saved ? { lesson: saved.id } : mod.lessons[0] ? { lesson: mod.lessons[0].id } : {}, { replace: true })} />
                  : lessonId ? <Lesson key={lessonId} mod={mod} lessonId={lessonId} prefs={prefs} />
                    : mod.lessons.length === 0 ? (
                      <Card><EmptyState icon={FilePlus2} title="This module has no lessons yet" description={canManage ? 'Write the first lesson: text, pictures, videos and attachments.' : 'Check back soon.'} action={canManage ? <Button icon={Plus} onClick={() => setParams({ new: '1' })}>Add a lesson</Button> : null} /></Card>
                    ) : <PageLoader />}
              </div>
            </div>
          )}
        </div>
      )}
    </QueryState>
  );
}

function LessonList({ mod, activeId, focus = false }) {
  const { canManage, base } = useClass();
  const [, setParams] = useSearchParams();
  const activeIndex = mod.lessons.findIndex((l) => l.id === activeId);
  const completedCount = mod.lessons.filter((l) => l.completed).length;
  return (
    <aside className={cn('no-print lg:sticky lg:top-32 lg:self-start', focus && 'lg:hidden')}>
      {/* A compact picker on phones, the full table of contents on larger screens. */}
      <div className="lg:hidden">
        <Card padded={false} className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand">Chapters</p>
              <p className="mt-0.5 text-xs text-faint">{activeIndex >= 0 ? `Chapter ${activeIndex + 1} of ${mod.lessons.length}` : `${mod.lessons.length} chapters`}</p>
            </div>
            {!canManage && <span className="shrink-0 text-xs font-medium tabular-nums text-soft">{completedCount}/{mod.lessons.length} complete</span>}
          </div>
          <div className="p-3">
            <Select aria-label="Choose a chapter" value={activeId ?? ''} onChange={(e) => setParams({ lesson: e.target.value })}>
              {!activeId && <option value="">Choose a chapter…</option>}
              {mod.lessons.map((l, i) => <option key={l.id} value={l.id} disabled={!canManage && l.locked}>Ch. {i + 1}: {l.title}{!canManage && l.completed ? ' (done)' : ''}</option>)}
            </Select>
            {!canManage && mod.lessonCount > 0 && (
              <div className="mt-3 flex items-center gap-2.5 text-xs text-faint">
                <ProgressBar value={mod.progressPercent} tone={mod.progressPercent === 100 ? 'ok' : 'brand'} label="Module reading progress" className="h-1.5" />
                <span className="shrink-0 tabular-nums">{mod.progressPercent}%</span>
              </div>
            )}
          </div>
        </Card>
      </div>
      <Card padded={false} className="hidden lg:block">
        {(mod.description || mod.objectives.length > 0) && (
          <div className="border-b border-line p-4">
            {mod.description && <p className="text-[13px] leading-relaxed text-soft">{mod.description}</p>}
            {mod.objectives.length > 0 && (
              <ul className="mt-2.5 space-y-1.5 text-[13px] text-soft">
                {mod.objectives.map((o) => <li key={o} className="flex gap-2"><Target className="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden="true" />{o}</li>)}
              </ul>
            )}
          </div>
        )}
        <nav aria-label="Chapters in this module" className="p-2">
          <ol>
            {mod.lessons.map((l, i) => {
              const locked = !canManage && l.locked;
              const content = (
                <>
                  {canManage ? <span className="grid size-5 shrink-0 place-items-center text-xs font-semibold tabular-nums text-faint">{i + 1}</span>
                    : l.completed ? <CheckCircle2 className="size-[18px] shrink-0 text-ok" aria-label="Completed" /> : locked ? <Lock className="size-[18px] shrink-0 text-faint" aria-label="Locked" /> : <Circle className="size-[18px] shrink-0 text-line-strong" aria-hidden="true" />}
                  <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug">{l.title}</span>
                  {canManage && l.status === 'DRAFT' && <span className="size-2 shrink-0 rounded-full bg-warn" title="Draft" aria-label="Draft" />}
                </>
              );
              return (
                <li key={l.id}>
                  {locked ? <span className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-faint">{content}</span>
                    : <Link to={`${base}/modules/${mod.id}?lesson=${l.id}`} aria-current={l.id === activeId ? 'page' : undefined} className={cn('flex items-center gap-2.5 rounded-lg px-2.5 py-2', l.id === activeId ? 'bg-brand-soft text-brand' : 'text-ink hover:bg-raised')}>{content}</Link>}
                </li>
              );
            })}
          </ol>
          {canManage && <Button variant="ghost" size="sm" icon={Plus} className="mt-1 w-full justify-start" onClick={() => setParams({ new: '1' })}>Add a lesson</Button>}
        </nav>
      </Card>
    </aside>
  );
}

function BookPageNavigation({ label, page, pageEnd = page, total, canPrevious, canNext, onPrevious, onNext, showHint = false, position = 'bottom' }) {
  const progress = total > 1 ? Math.round(((pageEnd - 1) / (total - 1)) * 100) : 0;
  const pageCountLabel = pageEnd > page ? `Pages ${page}–${pageEnd} of ${total}` : `Page ${page} of ${total}`;
  return (
    <div className="no-print" data-book-navigation={position}>
      <div className="mb-2 flex items-center gap-2.5">
        <ProgressBar value={progress} label="Progress through this book" className="h-1.5" />
        <span className="w-9 shrink-0 text-right text-xs tabular-nums text-faint">{progress}%</span>
      </div>
      <nav aria-label="Book page navigation" className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface/80 p-2 sm:px-3 sm:py-2.5">
        <Button variant="secondary" size="sm" icon={ArrowLeft} disabled={!canPrevious} onClick={onPrevious} aria-label="Previous page" className="shrink-0">
          Previous
        </Button>
        <span className="min-w-0 text-center text-xs font-medium text-soft">
          <span className="block truncate">{label}</span>
          <span className="block text-faint tabular-nums">{pageCountLabel}</span>
        </span>
        <Button variant="secondary" size="sm" icon={ArrowRight} disabled={!canNext} onClick={onNext} aria-label="Next page" className="shrink-0">
          Next
        </Button>
      </nav>
      {showHint && <p className="mt-1.5 text-center text-xs text-faint">Swipe left or right, use a horizontal trackpad gesture, or focus the reader and press ← / →.</p>}
    </div>
  );
}

function BookReader({ modSummary, prefs, immersive = false, canShowSpread: spreadAllowed = true }) {
  const { user } = useAuth();
  const { cls, canManage, base } = useClass();
  const [params, setParams] = useSearchParams();
  const [savingId, setSavingId] = useState(null);
  // The one note dialog of this book registers itself here, so any chapter can open it.
  const noteOpenRef = useRef(null);
  const registerNoteOpener = useCallback((handler) => { noteOpenRef.current = handler; }, []);
  const [location, setLocation] = useState(() => initialBookLocation(params, modSummary.lessons));
  const [resumePosition, setResumePosition] = useState(() => readBookPosition(user?.id, modSummary.id));
  const [resumePage, setResumePage] = useState(() => readBookPositionPage(user?.id, modSummary.id));
  const [measuredPagination, setMeasuredPagination] = useState(null);
  const layout = prefs.layout === 'two' && spreadAllowed ? 'two' : 'single';
  const pageStep = layout === 'two' ? 2 : 1;
  const pageStartRef = useRef(null);
  const flowRef = useRef(null);
  const chapterStartRefs = useRef(new Map());
  const endPageRef = useRef(null);

  const [offlineMap, setOfflineMap] = useState(() => {
    const map = {};
    for (const l of modSummary.lessons ?? []) map[l.id] = isLessonSavedOffline(user?.id, l.id);
    return map;
  });
  const [offlineBook, setOfflineBook] = useState(() => getOfflineModuleBook(user?.id, modSummary.id));

  useEffect(() => {
    setOfflineBook(getOfflineModuleBook(user?.id, modSummary.id));
  }, [modSummary.id, user?.id]);

  const bookQuery = useQuery({
    queryKey: ['class', cls.id, 'modules', modSummary.id, 'book'],
    queryFn: () => api.get(`/modules/${modSummary.id}/book`),
  });
  const readingOffline = Boolean(bookQuery.isError && bookQuery.error?.code === 'NETWORK' && offlineBook);
  const effectiveQuery = readingOffline
    ? { ...bookQuery, isError: false, isSuccess: true, data: offlineBook.book }
    : bookQuery;
  const readerReady = Boolean(effectiveQuery.data);
  const chapters = useMemo(
    () => effectiveQuery.data?.chapters ?? modSummary.lessons ?? [],
    [effectiveQuery.data?.chapters, modSummary.lessons],
  );
  const fallbackPageMap = useMemo(() => makeBookPageMap(chapters), [chapters]);
  const pageMapReady = measuredPagination?.chapters === chapters;
  const measuredColumnWidth = measuredPagination?.columnWidth ?? 0;
  const pageMap = pageMapReady ? measuredPagination.pageMap : fallbackPageMap;
  const pageIndex = bookPageIndexForLocation(pageMap, location);
  const lastPage = pageMap.length - 1;
  const navigationPageIndex = layout === 'two' ? Math.floor(pageIndex / pageStep) * pageStep : pageIndex;
  const canPreviousPage = navigationPageIndex > 0;
  const canNextPage = navigationPageIndex + pageStep <= lastPage;

  // The search string this reader last wrote. The router applies it a render later, so until it
  // does, `params` still describes the page the reader has just left: acting on it would drag the
  // reader back to that page for a frame and then forward again, which reads as a twitch.
  const pendingSearchRef = useRef(null);

  const updateUrlForLocation = useCallback((nextLocation) => {
    const nextParams = { view: 'book' };
    if (nextLocation.type === 'end') nextParams.end = '1';
    else if (nextLocation.type === 'chapter') {
      nextParams.chapter = nextLocation.chapterId;
      if (nextLocation.page > 0) nextParams.page = String(nextLocation.page + 1);
    } else if (nextLocation.page > 0) {
      nextParams.page = String(nextLocation.page + 1);
    }
    pendingSearchRef.current = new URLSearchParams(nextParams).toString();
    setParams(nextParams, { replace: true });
  }, [setParams]);

  const persistLocation = (nextLocation) => {
    const nextPosition = nextLocation.type === 'end'
      ? BOOK_POSITION_END
      : nextLocation.type === 'chapter'
        ? nextLocation.chapterId
        : null;
    const nextResumePage = nextLocation.type === 'chapter' ? nextLocation.page + 1 : 0;
    writeBookPosition(user?.id, modSummary.id, nextPosition);
    writeBookPositionPage(user?.id, modSummary.id, nextResumePage);
    setResumePosition(nextPosition);
    setResumePage(nextResumePage);
    updateUrlForLocation(nextLocation);
  };

  const goToPage = (nextPage) => {
    if (nextPage < 0 || nextPage > lastPage || nextPage === pageIndex) return;
    const nextLocation = bookLocationForPage(pageMap[nextPage]);
    setLocation(nextLocation);
    persistLocation(nextLocation);
  };

  /** A move of the spread: the next or previous page, by however many pages a spread holds. */
  const flipPage = (nextPage) => goToPage(nextPage);

  const pageNavigation = useBookNavigation({
    canPrevious: canPreviousPage,
    canNext: canNextPage,
    onPrevious: () => flipPage(Math.max(0, navigationPageIndex - pageStep)),
    onNext: () => flipPage(Math.min(lastPage, navigationPageIndex + pageStep)),
  });
  const bookSurfaceRef = pageNavigation.surfaceRef;
  const pageNavigationHandlers = navigationHandlers(pageNavigation);

  useEffect(() => {
    const search = params.toString();
    // Wait for our own write to land before trusting the URL again. Once it matches, the URL is the
    // reader's position once more (a back button or a pasted link still moves them).
    if (pendingSearchRef.current !== null) {
      if (search !== pendingSearchRef.current) return;
      pendingSearchRef.current = null;
    }
    const urlLocation = initialBookLocation(params, modSummary.lessons);
    if (!sameBookLocation(location, urlLocation)) setLocation(urlLocation);
  }, [location, modSummary.lessons, params]);

  useEffect(() => {
    if (!pageMapReady || measuredColumnWidth <= 0) return;
    const normalizedLocation = bookLocationForPage(pageMap[pageIndex]);
    if (!sameBookLocation(location, normalizedLocation)) {
      setLocation(normalizedLocation);
      updateUrlForLocation(normalizedLocation);
    }
  }, [location, measuredColumnWidth, pageIndex, pageMap, pageMapReady, updateUrlForLocation]);

  useEffect(() => {
    if (!readerReady || !pageMapReady || location.type === 'cover') return;
    const nextPosition = location.type === 'end' ? BOOK_POSITION_END : location.chapterId;
    const nextResumePage = location.type === 'chapter' ? location.page + 1 : 0;
    writeBookPosition(user?.id, modSummary.id, nextPosition);
    writeBookPositionPage(user?.id, modSummary.id, nextResumePage);
    setResumePosition((current) => (current === nextPosition ? current : nextPosition));
    setResumePage((current) => (current === nextResumePage ? current : nextResumePage));
  }, [location, modSummary.id, pageMapReady, readerReady, user?.id]);

  useLayoutEffect(() => {
    if (!readerReady) return undefined;
    const flow = flowRef.current;
    if (!flow) return undefined;

    let disposed = false;
    let frame = 0;
    let remeasured = false;
    const requestFrame = window.requestAnimationFrame?.bind(window) ?? ((callback) => window.setTimeout(callback, 0));
    const cancelFrame = window.cancelAnimationFrame?.bind(window) ?? window.clearTimeout.bind(window);
    const measure = () => {
      if (disposed) return;
      const height = flow.clientHeight;
      if (flow.clientWidth <= 0 || height <= 0) {
        setMeasuredPagination({ chapters, pageMap: fallbackPageMap, columnWidth: 0, gap: 0, stride: 0 });
        return;
      }

      const rootFontSize = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
      // The width and gap define the visible one- or two-page tracks. Keep the count automatic
      // so the continuous book stream can overflow into later page columns as content requires.
      flow.style.columnCount = 'auto';
      flow.style.webkitColumnCount = 'auto';
      flow.style.columnFill = 'auto';
      flow.style.webkitColumnFill = 'auto';
      const { gap, columnWidth } = bookColumnMetrics(flow, layout, rootFontSize);
      applyBookColumnWidth(flow, columnWidth);
      flow.style.setProperty('--book-page-width', `${columnWidth}px`);
      // Tables decide their own width before the pages are mapped: a table that fits stays fitted to
      // its column, and one that cannot fit keeps its natural width and scrolls. Deciding here means
      // the pagination below is measured with the tables already at their final width.
      const tablesChanged = fitBookTables(flow);
      const flowRect = flow.getBoundingClientRect();
      const stride = columnWidth + gap;
      const chapterElements = chapters.map((chapter) => chapterStartRefs.current.get(chapter.id));
      const breakElements = [...chapterElements, endPageRef.current].filter(Boolean);
      const setColumnBreakBefore = (element, value) => {
        element.style.breakBefore = value;
        element.style.webkitColumnBreakBefore = value === 'column' ? 'always' : 'auto';
      };
      breakElements.forEach((element) => setColumnBreakBefore(element, 'auto'));
      const firstRectForElement = (element) => {
        if (!element) return null;
        const rects = element.getClientRects?.();
        return (rects?.length ? rects[0] : null) ?? element.getBoundingClientRect?.() ?? null;
      };
      const pageForElement = (element, fallback) => {
        const rect = firstRectForElement(element);
        if (!rect || !Number.isFinite(rect.left)) return fallback;
        return Math.max(0, Math.round((rect.left - flowRect.left + flow.scrollLeft) / stride));
      };
      const hasEarlierTextInColumn = (element, column) => {
        const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (element.contains(node)) break;
          if (!node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = range.getClientRects?.();
          const found = rects
            ? [...rects].some((rect) => (
              rect.width > 1
              && rect.height > 1
              && rect.bottom > flowRect.top + 1
              && rect.top < flowRect.bottom - 1
              && Math.floor((rect.left - flowRect.left + flow.scrollLeft) / stride) === column
            ))
            : true;
          range.detach?.();
          if (found) return true;
        }
        return false;
      };

      // Move a chapter start only when its natural column already contains visible reading text.
      // Range rectangles must overlap the flow's vertical bounds; off-page overflow is not content
      // on the current page and must not push a chapter past an otherwise empty facing page.
      let previousStart = -1;
      [...chapterElements, endPageRef.current].forEach((element, index) => {
        if (!element) return;
        const fallback = index < chapters.length ? index + 1 : chapters.length + 1;
        const naturalColumn = pageForElement(element, fallback);
        const rect = firstRectForElement(element);
        const topOffset = rect ? rect.top - flowRect.top + flow.scrollTop : 0;
        const startsMidColumn = topOffset > Math.max(6, rootFontSize * 0.4);
        const repeatsPreviousColumn = naturalColumn <= previousStart;
        const shouldStartNewColumn = (startsMidColumn || repeatsPreviousColumn)
          && hasEarlierTextInColumn(element, naturalColumn);
        if (shouldStartNewColumn) setColumnBreakBefore(element, 'column');
        previousStart = Math.max(previousStart, pageForElement(element, fallback));
      });

      const chapterStarts = chapters.map((chapter, index) => (
        pageForElement(chapterStartRefs.current.get(chapter.id), index + 1)
      ));
      const endStart = pageForElement(endPageRef.current, chapters.length + 1);
      const pageMap = makeBookPageMap(chapters, chapterStarts, endStart);
      setMeasuredPagination({ chapters, pageMap, columnWidth, gap, stride });
      // Giving a table its natural width can make the chapter it sits in one page longer, so the map
      // just made may be out of date. Measure once more, with the tables already final.
      if (tablesChanged && !remeasured) {
        remeasured = true;
        if (frame) cancelFrame(frame);
        frame = requestFrame(() => {
          if (!disposed) measure();
        });
        return;
      }
      remeasured = false;
    };
    const scheduleMeasure = () => {
      if (disposed) return;
      if (frame) cancelFrame(frame);
      frame = requestFrame(() => {
        frame = 0;
        measure();
      });
    };

    measure();
    window.addEventListener('resize', scheduleMeasure);
    flow.addEventListener('load', scheduleMeasure, true);
    const fontSet = document.fonts;
    fontSet?.addEventListener?.('loadingdone', scheduleMeasure);
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    resizeObserver?.observe(flow);

    return () => {
      disposed = true;
      if (frame) cancelFrame(frame);
      window.removeEventListener('resize', scheduleMeasure);
      flow.removeEventListener('load', scheduleMeasure, true);
      fontSet?.removeEventListener?.('loadingdone', scheduleMeasure);
      resizeObserver?.disconnect();
    };
  }, [chapters, fallbackPageMap, layout, prefs.font, prefs.size, readerReady]);

  // A page is a place in the book's flow, so turning one is showing the spread it belongs to. The
  // flow is not transformed or copied: the columns are what the pagination was measured from, so
  // they stay exactly as they are and only the scroll position changes.
  useLayoutEffect(() => {
    const flow = flowRef.current;
    if (!flow || !pageMapReady || !measuredPagination?.stride) return;
    flow.scrollLeft = navigationPageIndex * measuredPagination.stride;
  }, [measuredPagination, navigationPageIndex, pageMapReady]);

  useEffect(() => {
    const flow = flowRef.current;
    if (!flow) return undefined;
    let restoreScrollLeft = 0;
    const beforePrint = () => {
      restoreScrollLeft = flow.scrollLeft;
      flow.scrollLeft = 0;
    };
    const afterPrint = () => {
      flow.scrollLeft = restoreScrollLeft;
    };
    window.addEventListener('beforeprint', beforePrint);
    window.addEventListener('afterprint', afterPrint);
    return () => {
      window.removeEventListener('beforeprint', beforePrint);
      window.removeEventListener('afterprint', afterPrint);
    };
  }, [readerReady]);

  const invalidate = [['class', cls.id], ['dashboard']];
  const toggleComplete = useAction(({ lessonId, done }) => (
    done ? api.post(`/lessons/${lessonId}/complete`) : api.delete(`/lessons/${lessonId}/complete`)
  ), { invalidate });
  const toggleBookmark = useAction(({ lessonId, on }) => (
    on ? api.post('/bookmarks', { lessonId }) : api.delete('/bookmarks', { lessonId })
  ), { invalidate: [['class', cls.id, 'modules', modSummary.id, 'book'], ['bookmarks']] });

  const toggleOfflineChapter = async (mod, ch) => {
    setSavingId(ch.id);
    try {
      if (offlineMap[ch.id]) {
        await removeOfflineLesson(user?.id, ch.id);
        setOfflineMap((m) => ({ ...m, [ch.id]: false }));
        setOfflineBook(getOfflineModuleBook(user?.id, modSummary.id));
        toast.info('Removed offline copy from this device.');
      } else {
        const entry = await saveLessonOffline(user?.id, { mod, lesson: ch });
        setOfflineMap((m) => ({ ...m, [ch.id]: true }));
        setOfflineBook(getOfflineModuleBook(user?.id, modSummary.id));
        toast.success(`Saved Chapter ${ch.chapterNumber} offline${entry.cachedFiles > 0 ? ` (${entry.cachedFiles} file${entry.cachedFiles === 1 ? '' : 's'} cached)` : ''}.`);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingId(null);
    }
  };

  if (effectiveQuery.isError && effectiveQuery.error?.code === 'MODULE_LOCKED') {
    return <Card><EmptyState icon={Lock} title="This module is locked" description={effectiveQuery.error.message} /></Card>;
  }

  return (
    <QueryState query={effectiveQuery}>
      {(book) => {
        const chapters = book.chapters ?? [];
        const totalReadTime = formatDuration(book.totalEstimatedMinutes || chapters.reduce((s, c) => s + (Number(c.estimatedMinutes) || 0), 0));
        const completedCount = chapters.filter((c) => c.completed).length;
        const progressPercent = chapters.length ? Math.round((completedCount / chapters.length) * 100) : 0;
        const resumeChapter = chapters.find((chapter) => chapter.id === resumePosition) ?? null;
        const resumeLocation = resumePosition === BOOK_POSITION_END
          ? { type: 'end' }
          : resumeChapter
            ? { type: 'chapter', chapterId: resumeChapter.id, page: Math.max(0, resumePage - 1) }
            : null;
        const resumePageIndex = resumeLocation ? bookPageIndexForLocation(pageMap, resumeLocation) : 0;
        const activePage = pageMap[pageIndex];
        const activeChapter = activePage?.type === 'chapter'
          ? chapters.find((chapter) => chapter.id === activePage.chapterId) ?? null
          : null;
        const pageTotal = pageMap.length;
        const visiblePageCount = Math.min(pageStep, Math.max(1, pageTotal - navigationPageIndex));
        const visiblePageIndices = Array.from({ length: visiblePageCount }, (_, offset) => navigationPageIndex + offset);
        const pageEndIndex = visiblePageIndices[visiblePageIndices.length - 1] ?? navigationPageIndex;
        const pageAt = (index) => pageMap[index] ?? pageMap[0];
        const labelForPage = (index) => {
          const page = pageAt(index);
          if (page?.type === 'end') return `End of ${book.title}`;
          if (page?.type === 'chapter') {
            const chapter = chapters.find((item) => item.id === page.chapterId);
            return chapter
              ? `Chapter ${chapter.chapterNumber} of ${chapters.length}: ${chapter.title}${page.page > 0 ? ' (continued)' : ''}`
              : 'Chapter';
          }
          return page?.page > 0 ? 'Module cover (continued)' : 'Module cover';
        };
        const announcementForPage = (index) => {
          const page = pageAt(index);
          if (page?.type === 'end') return `End of ${book.title}`;
          if (page?.type === 'chapter') {
            const chapter = chapters.find((item) => item.id === page.chapterId);
            return chapter
              ? `Chapter ${chapter.chapterNumber} of ${chapters.length}: ${chapter.title}${page.page > 0 ? `, page ${page.page + 1}` : ''}`
              : 'Chapter';
          }
          return page?.page > 0 ? `Module cover, page ${page.page + 1}` : `Module cover: ${book.title}`;
        };
        const pageLabel = labelForPage(navigationPageIndex);
        const pageRangeLabel = pageEndIndex > navigationPageIndex
          ? `Pages ${navigationPageIndex + 1}–${pageEndIndex + 1} of ${pageTotal}`
          : `Page ${navigationPageIndex + 1} of ${pageTotal}`;
        const pageAnnouncement = `${pageRangeLabel}: ${visiblePageIndices.map(announcementForPage).join('; ')}`;
        const isPageVisible = (index) => visiblePageIndices.includes(index);
        const isCoverVisible = visiblePageIndices.some((index) => pageAt(index)?.type === 'cover');
        const isChapterVisible = (chapterId) => visiblePageIndices.some((index) => {
          const page = pageAt(index);
          return page?.type === 'chapter' && page.chapterId === chapterId;
        });
        const firstPageForChapter = (chapterId) => pageMap.findIndex((page) => page.type === 'chapter' && page.chapterId === chapterId);
        const endPageIndex = pageMap.findIndex((page) => page.type === 'end');
        const spreadSideForPage = (index) => layout === 'two' && isPageVisible(index)
          ? (index === navigationPageIndex ? 'left' : 'right')
          : undefined;
        const scrollToChapter = (id) => {
          const index = bookPageIndexForLocation(pageMap, { type: 'chapter', chapterId: id, page: 0 });
          goToPage(index);
        };

        return (
          <div
            ref={(node) => {
              pageStartRef.current = node;
              bookSurfaceRef(node);
            }}
            data-book-reader
            data-reader-layout={layout}
            role="region"
            tabIndex={0}
            aria-label={`Book reader: ${book.title}`}
            aria-describedby={`book-page-turn-help-${modSummary.id}`}
            {...pageNavigationHandlers}
            className={cn(
              'book-reader-surface grid min-w-0 grid-cols-1 gap-4 sm:gap-6',
              prefs.focus ? 'mx-auto max-w-4xl' : layout === 'two' ? 'lg:grid-cols-[16rem_minmax(0,1fr)]' : 'lg:grid-cols-[18rem_minmax(0,1fr)]',
            )}
          >
            <p className="sr-only" aria-live="polite" aria-atomic="true">{pageAnnouncement}</p>
            <p id={`book-page-turn-help-${modSummary.id}`} className="sr-only">Swipe left or right, use a horizontal trackpad gesture, or focus the reader and press left or right arrow keys.</p>
            <aside className={cn('no-print lg:sticky lg:top-32 lg:self-start', prefs.focus && 'lg:hidden')}>
              <div className="lg:hidden">
                <Card padded={false} className="overflow-hidden">
                  <div className="flex items-center justify-between gap-3 border-b border-line px-3.5 py-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-brand">Table of contents</p>
                      {totalReadTime && <p className="mt-0.5 flex items-center gap-1 text-xs text-faint"><Clock className="size-3.5" aria-hidden="true" />About {totalReadTime} total</p>}
                    </div>
                    <span className="shrink-0 text-xs font-medium tabular-nums text-soft">{canManage ? `${chapters.length} chapters` : `${completedCount}/${chapters.length} complete`}</span>
                  </div>
                  {!canManage && chapters.length > 0 && (
                    <div className="flex items-center gap-2.5 px-3.5 pt-3 text-xs text-faint">
                      <ProgressBar value={progressPercent} tone={progressPercent === 100 ? 'ok' : 'brand'} label="Module reading progress" className="h-1.5" />
                      <span className="shrink-0 tabular-nums">{progressPercent}%</span>
                    </div>
                  )}
                  <div className="p-3">
                    <Select
                      aria-label="Jump to chapter"
                      value={activeChapter ? String(pageIndex - 1) : ''}
                      onChange={(e) => goToPage(Number(e.target.value) + 1)}
                    >
                      <option value="" disabled>Jump to chapter…</option>
                      {chapters.map((ch, index) => (
                        <option key={ch.id} value={index}>
                          Ch. {ch.chapterNumber}: {ch.title}{!canManage && ch.completed ? ' (done)' : !canManage && ch.locked ? ' (locked)' : ''}
                        </option>
                      ))}
                    </Select>
                  </div>
                </Card>
              </div>
              <Card padded={false} className="hidden lg:block">
                <div className="border-b border-line p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand">Table of contents</p>
                  {!canManage && chapters.length > 0 && (
                    <div className="mt-2.5 flex items-center gap-2.5 text-xs text-faint">
                      <ProgressBar value={progressPercent} tone={progressPercent === 100 ? 'ok' : 'brand'} label="Module reading progress" className="h-1.5" />
                      <span className="shrink-0 tabular-nums">{completedCount}/{chapters.length}</span>
                    </div>
                  )}
                  {totalReadTime && <p className="mt-2 flex items-center gap-1 text-xs text-faint"><Clock className="size-3.5" aria-hidden="true" />About {totalReadTime} total</p>}
                </div>
                <nav aria-label="Module book table of contents" className="max-h-[65vh] overflow-y-auto p-2">
                  <ol className="space-y-0.5">
                    {chapters.map((ch) => {
                      const locked = !canManage && ch.locked;
                      return (
                        <li key={ch.id}>
                          <a
                            href={`#chapter-${ch.id}`}
                            onClick={(e) => {
                              e.preventDefault();
                              scrollToChapter(ch.id);
                            }}
                            aria-current={activeChapter?.id === ch.id ? 'page' : undefined}
                            className={cn(
                              'flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors',
                              activeChapter?.id === ch.id ? 'bg-brand-soft text-brand' : locked ? 'text-faint hover:bg-raised/60' : 'text-ink hover:bg-raised',
                            )}
                          >
                            {canManage ? (
                              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded bg-raised text-[11px] font-semibold tabular-nums text-soft">{ch.chapterNumber}</span>
                            ) : ch.completed ? (
                              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-label="Completed" />
                            ) : locked ? (
                              <Lock className="mt-0.5 size-4 shrink-0 text-faint" aria-label="Locked" />
                            ) : (
                              <Circle className="mt-0.5 size-4 shrink-0 text-line-strong" aria-hidden="true" />
                            )}
                            <span className="min-w-0 flex-1 leading-snug">
                              <span className="block font-medium">{ch.title}</span>
                              {ch.estimatedMinutes ? <span className="block text-[11px] text-faint">{ch.estimatedMinutes} min</span> : null}
                            </span>
                          </a>
                        </li>
                      );
                    })}
                  </ol>
                </nav>
              </Card>
            </aside>

            <div className="min-w-0 space-y-6" data-book-content>
              {readingOffline && (
                <Alert tone="info">
                  <WifiOff className="mr-1.5 inline size-4" aria-hidden="true" />
                  You are offline. Showing chapters saved on this device {relativeTime(offlineBook.savedAt)}.
                </Alert>
              )}
              {!immersive && (
                <BookPageNavigation
                  label={pageLabel}
                  page={navigationPageIndex + 1}
                  pageEnd={pageEndIndex + 1}
                  total={pageTotal}
                  canPrevious={canPreviousPage}
                  canNext={canNextPage}
                  onPrevious={() => flipPage(Math.max(0, navigationPageIndex - pageStep))}
                  onNext={() => flipPage(Math.min(lastPage, navigationPageIndex + pageStep))}
                  showHint
                  position="top"
                />
              )}
              <div
                className="book-page-spread rounded-2xl border border-line bg-surface shadow-card"
                data-layout={layout}
                data-page-count={visiblePageIndices.length}
                data-total-pages={pageTotal}
                data-testid="book-page-spread"
              >
                <div
                  className="book-page-flow"
                  ref={flowRef}
                  data-testid="book-page-flow"
                >
                  {/* The cover and every chapter stay in one flowing book stream so columns never
                      advance into the next chapter until the current chapter has fully ended. */}
                  <article
                    className="book-page book-cover"
                    data-book-page="0"
                    data-book-cover-start
                    data-spread-side={spreadSideForPage(0)}
                    aria-hidden={!isCoverVisible}
                    inert={!isCoverVisible}
                  >
              <Card className="book-page-card border-t-4 border-t-brand p-4 sm:p-6 print:border-0 print:shadow-none">
                <div className="reader-scaled-content mx-auto max-w-[68ch]" data-reader-size={prefs.size}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand">
                      <BookOpen className="size-4" aria-hidden="true" />
                      Learning Module
                      <span>· {plural(chapters.length, 'chapter')}</span>
                      {totalReadTime && <span>· {totalReadTime}</span>}
                    </p>
                    <div className="no-print flex flex-wrap items-center gap-1.5">
                      {canManage && (
                        <ModuleExportMenu
                          variant="ghost"
                          size="sm"
                          onExport={(format) => downloadModuleDocument({ path: `/modules/${book.id}/export`, format, title: book.title })}
                          title="Download this module as PDF or Word"
                        />
                      )}
                      <Button variant="ghost" size="sm" icon={Printer} onClick={() => window.print()}>
                        Print module
                      </Button>
                    </div>
                  </div>
                  <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl text-balance">{book.title}</h1>
                  {book.description && (
                    <p className={cn('mt-3 text-base leading-relaxed text-soft', prefs.font === 'serif' && 'font-serif text-[1.06rem]')}>
                      {book.description}
                    </p>
                  )}

                  {pageIndex === 0 && resumePageIndex > 0 && (
                    <div className="no-print mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-brand/30 bg-brand-soft p-3.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink">Continue where you left off</p>
                        <p className="mt-0.5 truncate text-xs text-soft">{resumeChapter ? `Chapter ${resumeChapter.chapterNumber}: ${resumeChapter.title}` : `End of ${book.title}`}</p>
                      </div>
                      <Button variant="secondary" size="sm" icon={ArrowRight} onClick={() => goToPage(resumePageIndex)}>
                        {pageMap[resumePageIndex]?.type === 'end' ? 'Return to end' : 'Continue reading'}
                      </Button>
                    </div>
                  )}

                  {book.objectives?.length > 0 && (
                    <section className="mt-5 rounded-xl border border-line bg-raised/55 p-4" aria-labelledby="module-cover-objectives">
                      <h2 id="module-cover-objectives" className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink">
                        <Target className="size-4 text-brand" aria-hidden="true" />
                        Learning Objectives
                      </h2>
                      <ol className="mt-2.5 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-soft">
                        {book.objectives.map((obj) => <li key={obj}>{obj}</li>)}
                      </ol>
                    </section>
                  )}

                  <section className="book-cover-toc mt-6 border-t border-line pt-5" aria-labelledby="module-cover-toc">
                    <h2 id="module-cover-toc" className="text-xs font-semibold uppercase tracking-wider text-faint">Chapters in this module</h2>
                    <ol className="mt-3 divide-y divide-line rounded-xl border border-line">
                      {chapters.map((ch) => (
                        <li key={ch.id}>
                          <a
                            href={`#chapter-${ch.id}`}
                            aria-current={activeChapter?.id === ch.id ? 'page' : undefined}
                            onClick={(e) => {
                              e.preventDefault();
                              scrollToChapter(ch.id);
                            }}
                            className={cn('flex items-start gap-3 px-3 py-3 text-sm transition-colors hover:bg-raised sm:px-3.5', activeChapter?.id === ch.id && 'bg-brand-soft/60')}
                          >
                            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-brand-soft text-xs font-bold tabular-nums text-brand">
                              {ch.chapterNumber}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className={cn('block line-clamp-2 break-words font-medium leading-snug', !canManage && ch.locked ? 'text-faint' : 'text-ink')}>{ch.title}</span>
                              <span className="block text-xs text-faint">
                                {LESSON_KINDS[ch.kind] ?? 'Lesson'}{ch.estimatedMinutes ? ` · ${ch.estimatedMinutes} min` : ''}
                              </span>
                            </span>
                            {!canManage && ch.completed && <Badge tone="ok" icon={CheckCircle2}>Done</Badge>}
                            {!canManage && ch.locked && <Badge icon={Lock}>Locked</Badge>}
                            {canManage && ch.status === 'DRAFT' && <Badge tone="warn">Draft</Badge>}
                          </a>
                        </li>
                      ))}
                    </ol>
                  </section>

                  {book.resources?.length > 0 && (
                    <section className="mt-6 border-t border-line pt-5" aria-labelledby="module-cover-resources">
                      <h2 id="module-cover-resources" className="mb-3 text-xs font-semibold uppercase tracking-wider text-faint">Module Resources</h2>
                      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {book.resources.map((r) => (
                          <ResourceItem key={r.id} resource={r} canManage={canManage} classId={cls.id} teacherId={cls.teacher?.id} />
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              </Card>
              </article>

              {chapters.map((ch, idx) => {
                const nextChapter = chapters[idx + 1];
                const locked = !canManage && ch.locked;
                const chapterPageIndex = firstPageForChapter(ch.id);
                const visiblePage = isChapterVisible(ch.id);
                const spreadSide = spreadSideForPage(chapterPageIndex);
                const pageClassName = 'book-page book-chapter scroll-mt-24';
                const registerChapterStart = (node) => {
                  if (node) chapterStartRefs.current.set(ch.id, node);
                  else chapterStartRefs.current.delete(ch.id);
                };

                if (locked) {
                  return (
                    <article
                      key={ch.id}
                      ref={registerChapterStart}
                      id={`chapter-${ch.id}`}
                      className={pageClassName}
                      data-book-page={chapterPageIndex}
                      data-book-chapter-start={ch.id}
                      data-spread-side={spreadSide}
                      aria-hidden={!visiblePage}
                      inert={!visiblePage}
                    >
                      <Card className="book-page-card border-dashed bg-raised/35 p-4 sm:p-6">
                        <div className="reader-scaled-content mx-auto flex max-w-[68ch] items-start gap-3" data-reader-size={prefs.size}>
                          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-raised text-faint"><Lock className="size-4" aria-hidden="true" /></span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold uppercase tracking-wider text-faint">Chapter {ch.chapterNumber} of {chapters.length} · Locked</p>
                            <h2 className="mt-1 text-lg font-bold text-ink">{ch.title}</h2>
                            <p className="mt-1 text-sm text-soft">{ch.lockedReason || 'Complete the previous required chapter above to unlock this reading.'}</p>
                          </div>
                        </div>
                      </Card>
                    </article>
                  );
                }

                return (
                  <article
                    key={ch.id}
                    ref={registerChapterStart}
                    id={`chapter-${ch.id}`}
                    className={pageClassName}
                    data-book-page={chapterPageIndex}
                    data-book-chapter-start={ch.id}
                    data-spread-side={spreadSide}
                    aria-hidden={!visiblePage}
                    inert={!visiblePage}
                  >
                    <Card className="book-page-card p-4 sm:p-6 print:border-0 print:shadow-none">
                      <div className="reader-scaled-content mx-auto max-w-[68ch]" data-reader-size={prefs.size}>
                        <header className="book-page-keep-together mb-6 border-b border-line pb-5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand">
                                <span>Chapter {ch.chapterNumber} of {chapters.length}</span>
                                <span className="text-faint">·</span>
                                <Badge tone="brand">{LESSON_KINDS[ch.kind] ?? 'Lesson'}</Badge>
                                {ch.estimatedMinutes ? <span className="flex items-center gap-1 font-medium normal-case tracking-normal text-faint"><Clock className="size-3.5" aria-hidden="true" />~{ch.estimatedMinutes} min read</span> : null}
                                {canManage && ch.status === 'DRAFT' && <Badge tone="warn">Draft</Badge>}
                              </p>
                              <h2 className="mt-2.5 text-2xl font-bold tracking-tight text-ink sm:text-[1.65rem] text-balance">{ch.title}</h2>
                            </div>
                            <div className="no-print flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:shrink-0">
                              <Button
                                variant={offlineMap[ch.id] ? 'soft' : 'ghost'}
                                size="sm"
                                icon={offlineMap[ch.id] ? Check : Download}
                                loading={savingId === ch.id}
                                aria-pressed={Boolean(offlineMap[ch.id])}
                                className={offlineMap[ch.id] ? 'text-ok' : ''}
                                onClick={() => toggleOfflineChapter(book, ch)}
                              >
                                {offlineMap[ch.id] ? 'Offline' : 'Save offline'}
                              </Button>
                              {!canManage && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={ch.bookmarked ? BookmarkCheck : Bookmark}
                                  aria-pressed={Boolean(ch.bookmarked)}
                                  className={ch.bookmarked ? 'text-brand' : ''}
                                  onClick={() => toggleBookmark.mutate({ lessonId: ch.id, on: !ch.bookmarked })}
                                >
                                  {ch.bookmarked ? 'Saved' : 'Save'}
                                </Button>
                              )}
                              {canManage && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={Pencil}
                                  onClick={() => setParams({ lesson: ch.id, edit: '1' })}
                                >
                                  Edit
                                </Button>
                              )}
                            </div>
                          </div>
                          {ch.objectives?.length > 0 && (
                            <ul className="book-page-keep-together mt-3.5 space-y-1 text-sm text-soft">
                              {ch.objectives.map((o) => <li key={o} className="flex gap-2"><Target className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />{o}</li>)}
                            </ul>
                          )}
                        </header>

                        <ChapterHighlighting cls={cls} lessonId={ch.id} highlights={ch.highlights} prefs={prefs} canHighlight={visiblePage} onAskForNote={registerNoteOpener}>
                          {({ highlights: chapterHighlights, colour, canHighlight, onHighlight, onNote, onRecolour, onRemove }) => (
                            <HighlightableText
                              html={ch.contentHtml}
                              className={bookTextClasses(prefs)}
                              highlights={chapterHighlights}
                              colour={colour}
                              canHighlight={canHighlight}
                              onHighlight={onHighlight}
                              onNote={onNote}
                              onRecolour={onRecolour}
                              onRemove={onRemove}
                              lessonTitle={ch.title}
                              empty={<p className="text-sm text-faint">{canManage ? 'This chapter has no content yet. Choose Edit to write it.' : 'This chapter has no content yet.'}</p>}
                            />
                          )}
                        </ChapterHighlighting>
                        {ch.visual && <LearningVisual visual={ch.visual} />}
                        {ch.selfCheck && <QuickCheck check={ch.selfCheck} />}


                        {ch.resources?.length > 0 && (
                          <section className="mt-8 border-t border-line pt-5" aria-label={`Attachments for ${ch.title}`}>
                            <h3 className="mb-3 text-sm font-semibold text-ink">Chapter attachments</h3>
                            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {ch.resources.map((r) => (
                                <ResourceItem key={r.id} resource={r} canManage={canManage} classId={cls.id} teacherId={cls.teacher?.id} />
                              ))}
                            </ul>
                          </section>
                        )}

                        {!canManage && (
                          <footer className="book-page-keep-together no-print mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                            {ch.completed ? (
                              <span className="inline-flex items-center gap-2.5 text-sm font-medium text-ok">
                                <CheckCircle2 className="size-5" aria-hidden="true" />
                                Chapter {ch.chapterNumber} completed
                                <button
                                  type="button"
                                  onClick={() => toggleComplete.mutate({ lessonId: ch.id, done: false })}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-faint hover:text-ink"
                                >
                                  <Undo2 className="size-3.5" aria-hidden="true" />
                                  Undo
                                </button>
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                icon={CheckCircle2}
                                loading={toggleComplete.isPending}
                                onClick={() => toggleComplete.mutate({ lessonId: ch.id, done: true })}
                              >
                                Mark Chapter {ch.chapterNumber} as completed
                              </Button>
                            )}
                            {nextChapter && !nextChapter.locked && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => scrollToChapter(nextChapter.id)}
                              >
                                Next: {nextChapter.title}
                                <ArrowRight className="size-4" aria-hidden="true" />
                              </Button>
                            )}
                            {nextChapter?.locked && (
                              <span className="flex items-center gap-1.5 text-xs text-faint">
                                <Lock className="size-3.5" aria-hidden="true" />
                                Complete this chapter to unlock Chapter {nextChapter.chapterNumber}
                              </span>
                            )}
                          </footer>
                        )}
                      </div>
                    </Card>
                  </article>
                );
              })}

              {/* End-of-Module Epilogue */}
              <article
                ref={endPageRef}
                className="book-page book-end-page"
                data-book-page={endPageIndex}
                data-book-end-start
                data-spread-side={spreadSideForPage(endPageIndex)}
                aria-hidden={!isPageVisible(endPageIndex)}
                inert={!isPageVisible(endPageIndex)}
              >
              <Card className="book-page-card no-print bg-raised/40 p-4 sm:p-6">
                <div className="reader-scaled-content mx-auto flex max-w-[68ch] flex-wrap items-center justify-between gap-4" data-reader-size={prefs.size}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">
                      {!canManage && progressPercent === 100
                        ? `You have completed all ${plural(chapters.length, 'chapter')} in “${book.title}”.`
                        : `End of “${book.title}”`}
                    </p>
                    <p className="mt-0.5 text-xs text-soft">
                      {!canManage
                        ? `${completedCount} of ${chapters.length} chapters marked complete.`
                        : 'Switch back to Chapter view or open individual lessons to reorder or add attachments.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="ghost" size="sm" icon={Printer} onClick={() => window.print()}>Print module</Button>
                    <Button variant="secondary" size="sm" to={`${base}/modules`}>Back to all lessons</Button>
                  </div>
                </div>
              </Card>
              </article>
                </div>
              </div>
              <BookPageNavigation
                label={pageLabel}
                page={navigationPageIndex + 1}
                pageEnd={pageEndIndex + 1}
                total={pageTotal}
                canPrevious={canPreviousPage}
                canNext={canNextPage}
                onPrevious={() => flipPage(Math.max(0, navigationPageIndex - pageStep))}
                onNext={() => flipPage(Math.min(lastPage, navigationPageIndex + pageStep))}
                position="bottom"
              />
              {isPageVisible(endPageIndex) && canShowModuleStudyCoach(canManage, chapters) && (
                <StudyCoachPanel key={book.id} lessonId={chapters[0].id} lessonTitle={book.title} canManage={canManage} enabledForStudents={book.aiStudyCoachEnabled} />
              )}
              <ModuleNoteDialog cls={cls} onOpen={registerNoteOpener} />
            </div>
          </div>
        );
      }}
    </QueryState>
  );
}

function Lesson({ mod, lessonId, prefs = DEFAULT_READER_PREFS }) {
  const { user } = useAuth();
  const { cls, canManage, base } = useClass();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(() => canManage && params.get('edit') === '1');
  const [dialog, setDialog] = useState(null);
  const [assignmentNotice, setAssignmentNotice] = useState(null);
  const [savedOffline, setSavedOffline] = useState(() => isLessonSavedOffline(user?.id, lessonId));
  const [savingOffline, setSavingOffline] = useState(false);
  const lessonReaderRef = useRef(null);
  const query = useQuery({ queryKey: ['class', cls.id, 'lesson', lessonId], queryFn: () => api.get(`/lessons/${lessonId}`) });
  const offlineEntry = getOfflineLesson(user?.id, lessonId);
  const readingOffline = Boolean(query.isError && query.error?.code === 'NETWORK' && offlineEntry);
  const effectiveQuery = readingOffline
    ? { ...query, isError: false, isSuccess: true, data: offlineEntry.lesson }
    : query;
  const loadedLesson = effectiveQuery.data;
  const canGoPrevious = Boolean(loadedLesson?.previous);
  const canGoNext = Boolean(loadedLesson?.next && (canManage || !loadedLesson.next.locked));
  const goToLesson = (target) => {
    if (target) navigate(`${base}/modules/${mod.id}?lesson=${target.id}`);
  };
  const pageNavigation = useBookNavigation({
    canPrevious: canGoPrevious,
    canNext: canGoNext,
    onPrevious: () => goToLesson(loadedLesson?.previous),
    onNext: () => goToLesson(loadedLesson?.next),
  });
  const lessonSurfaceRef = pageNavigation.surfaceRef;
  const pageNavigationHandlers = navigationHandlers(pageNavigation);
  const invalidate = [['class', cls.id], ['dashboard']];
  const complete = useAction((done) => (done ? api.post(`/lessons/${lessonId}/complete`) : api.delete(`/lessons/${lessonId}/complete`)), { invalidate });
  const bookmark = useAction((on) => (on ? api.post('/bookmarks', { lessonId }) : api.delete('/bookmarks', { lessonId })), { invalidate: [['class', cls.id, 'lesson', lessonId], ['bookmarks']] });
  const remove = useAction(() => api.delete(`/lessons/${lessonId}`), { invalidate, success: 'Lesson deleted.', onSuccess: () => navigate(`${base}/modules/${mod.id}`, { replace: true }) });
  const readOnly = cls.status === 'ARCHIVED';

  const chapterIndex = useMemo(() => {
    const idx = (mod.lessons ?? []).findIndex((l) => l.id === lessonId);
    return idx >= 0 ? idx : 0;
  }, [mod.lessons, lessonId]);

  useEffect(() => {
    setSavedOffline(isLessonSavedOffline(user?.id, lessonId));
  }, [user?.id, lessonId]);

  useEffect(() => {
    if (loadedLesson?.id !== lessonId) return;
    // The lesson's `scroll-margin-top` (index.css) keeps this from parking its first line underneath
    // the sticky header, which would open the reader on a title nobody can see.
    lessonReaderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loadedLesson?.id, lessonId]);

  useEffect(() => {
    setEditing(canManage && params.get('edit') === '1');
  }, [canManage, params, lessonId]);

  const closeEditor = () => {
    setEditing(false);
    if (params.get('edit')) setParams({ lesson: lessonId }, { replace: true });
  };

  const toggleOffline = async (lesson) => {
    setSavingOffline(true);
    try {
      if (savedOffline) {
        await removeOfflineLesson(user?.id, lesson.id);
        setSavedOffline(false);
        toast.info('Removed offline copy from this device.');
      } else {
        const entry = await saveLessonOffline(user?.id, { mod, lesson });
        setSavedOffline(true);
        toast.success(`Saved for offline study${entry.cachedFiles > 0 ? ` (${entry.cachedFiles} file${entry.cachedFiles === 1 ? '' : 's'} cached)` : ''}.`);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingOffline(false);
    }
  };

  if (effectiveQuery.isError && effectiveQuery.error.code === 'LESSON_LOCKED') {
    return <Card><EmptyState icon={Lock} title="This lesson is locked" description={effectiveQuery.error.message} /></Card>;
  }
  return (
    <QueryState query={effectiveQuery}>
      {(lesson) => editing ? <LessonEditor mod={mod} lesson={lesson} onDone={closeEditor} /> : (
        <article
          ref={(node) => {
            lessonReaderRef.current = node;
            lessonSurfaceRef(node);
          }}
          data-lesson-reader
          role="region"
          tabIndex={0}
          aria-label={`Lesson reader: ${lesson.title}`}
          aria-describedby={`lesson-page-turn-help-${lessonId}`}
          {...pageNavigationHandlers}
          className="book-reader-surface"
        >
          {assignmentNotice && (
            <Alert
              tone="ok"
              className="mb-4"
              title="Draft assignment created"
              action={<Button size="sm" variant="secondary" to={`/classes/${assignmentNotice.classId}/assignments/${assignmentNotice.id}`}>Review draft</Button>}
            >
              “{assignmentNotice.title}” was saved as a draft{assignmentNotice.withRubric ? ' with a grading rubric' : ''}. {assignmentNotice.countedInGradebook
                ? 'It will count toward its selected gradebook category when graded.'
                : 'It is not counted in the gradebook, but the teacher can still score it.'} Students will not see it until you publish it.
            </Alert>
          )}
          {readingOffline && (
            <Alert tone="info" className="mb-4">
              <WifiOff className="mr-1.5 inline size-4" aria-hidden="true" />
              You are offline. Reading copy saved on this device {relativeTime(offlineEntry.savedAt)}.
            </Alert>
          )}
          <Card className="p-4 sm:p-6 print:border-0 print:shadow-none">
            <div className="reader-scaled-content mx-auto max-w-[68ch]" data-reader-size={prefs.size}>
              <header className="mb-6 border-b border-line pb-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand">
                      {mod.lessons?.length > 0 && <span>Chapter {chapterIndex + 1} of {mod.lessons.length}</span>}
                      <Badge tone="brand">{LESSON_KINDS[lesson.kind] ?? 'Lesson'}</Badge>
                      {lesson.estimatedMinutes ? <span className="flex items-center gap-1 font-medium normal-case tracking-normal text-faint"><Clock className="size-3.5" aria-hidden="true" />about {lesson.estimatedMinutes} min</span> : null}
                      {canManage && lesson.status === 'DRAFT' && <Badge tone="warn">Draft — hidden from students</Badge>}
                      <span className="font-normal normal-case tracking-normal text-faint">Updated {relativeTime(lesson.updatedAt)}</span>
                    </p>
                    <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-ink sm:text-[1.7rem] text-balance">{lesson.title}</h1>
                  </div>
                  <div className="no-print hidden max-w-full flex-wrap items-center gap-1.5 sm:flex sm:w-full sm:justify-end lg:w-auto">
                    <Button
                      variant={savedOffline ? 'soft' : 'ghost'}
                      size="sm"
                      icon={savedOffline ? Check : Download}
                      loading={savingOffline}
                      aria-pressed={savedOffline}
                      className={savedOffline ? 'text-ok' : ''}
                      onClick={() => toggleOffline(lesson)}
                    >
                      {savedOffline ? 'Offline ready' : 'Save offline'}
                    </Button>
                    {!canManage && <Button variant="ghost" size="sm" icon={lesson.bookmarked ? BookmarkCheck : Bookmark} aria-pressed={lesson.bookmarked} className={lesson.bookmarked ? 'text-brand' : ''} onClick={() => bookmark.mutate(!lesson.bookmarked)}>{lesson.bookmarked ? 'Saved' : 'Save'}</Button>}
                    <Button variant="ghost" size="sm" icon={Printer} onClick={() => window.print()} aria-label="Print this lesson" />
                    {canManage && <Button variant="secondary" size="sm" icon={Share2} onClick={() => setDialog('post')}>Post to classes</Button>}
                    {canManage && !readOnly && <Button variant="secondary" size="sm" icon={FilePlus2} onClick={() => setDialog('new-assignment')}>New assignment</Button>}
                    {canManage && !readOnly && <Button variant="secondary" size="sm" icon={ClipboardList} onClick={() => { setAssignmentNotice(null); setDialog('assignment'); }}>Create assignment draft</Button>}
                    {canManage && !readOnly && <Button variant="secondary" size="sm" icon={FileQuestion} onClick={() => setDialog('quiz')}>Create quiz</Button>}
                    {canManage && !readOnly && <Button variant="secondary" size="sm" icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
                    {canManage && !readOnly && <Button variant="dangerGhost" size="sm" icon={Trash2} onClick={() => setDialog('delete')} aria-label="Delete this lesson" />}
                  </div>
                  {canManage ? (
                    <div className="no-print flex w-full items-center gap-2 sm:hidden">
                      {!readOnly && <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)} className="min-w-0 flex-1">Edit lesson</Button>}
                      <Menu trigger={({ toggle, props }) => <IconButton icon={MoreHorizontal} label="More lesson actions" onClick={toggle} {...props} />}>
                        <MenuItem icon={Download} onClick={() => toggleOffline(lesson)}>{savedOffline ? 'Remove offline copy' : 'Save offline'}</MenuItem>
                        <MenuItem icon={Printer} onClick={() => window.print()}>Print lesson</MenuItem>
                        <MenuItem icon={Share2} onClick={() => setDialog('post')}>Post to classes</MenuItem>
                        {!readOnly && <MenuItem icon={FilePlus2} onClick={() => setDialog('new-assignment')}>New assignment</MenuItem>}
                        {!readOnly && <MenuItem icon={ClipboardList} onClick={() => { setAssignmentNotice(null); setDialog('assignment'); }}>Create assignment draft</MenuItem>}
                        {!readOnly && <MenuItem icon={FileQuestion} onClick={() => setDialog('quiz')}>Create quiz</MenuItem>}
                        {!readOnly && <MenuItem icon={Trash2} tone="danger" onClick={() => setDialog('delete')}>Delete lesson</MenuItem>}
                      </Menu>
                    </div>
                  ) : (
                    <div className="no-print grid w-full grid-cols-2 gap-1.5 sm:hidden">
                      <Button variant={savedOffline ? 'soft' : 'ghost'} size="sm" icon={savedOffline ? Check : Download} loading={savingOffline} aria-pressed={savedOffline} className={cn('w-full', savedOffline && 'text-ok')} onClick={() => toggleOffline(lesson)}>
                        {savedOffline ? 'Offline ready' : 'Save offline'}
                      </Button>
                      <Button variant="ghost" size="sm" icon={lesson.bookmarked ? BookmarkCheck : Bookmark} aria-pressed={lesson.bookmarked} className={cn('w-full', lesson.bookmarked && 'text-brand')} onClick={() => bookmark.mutate(!lesson.bookmarked)}>
                        {lesson.bookmarked ? 'Saved' : 'Save'}
                      </Button>
                      <Button variant="ghost" size="sm" icon={Printer} onClick={() => window.print()} className="col-span-2 w-full">Print lesson</Button>
                    </div>
                  )}
                </div>
                {lesson.objectives.length > 0 && (
                  <ul className="mt-3.5 space-y-1 text-sm text-soft">
                    {lesson.objectives.map((o) => <li key={o} className="flex gap-2"><Target className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />{o}</li>)}
                  </ul>
                )}
              </header>

              <ChapterHighlighting cls={cls} lessonId={lessonId} highlights={lesson.highlights} prefs={prefs}>
                {({ highlights: lessonHighlights, colour, canHighlight, onHighlight, onNote, onRecolour, onRemove }) => (
                  <HighlightableText
                    html={lesson.contentHtml}
                    className={bookTextClasses(prefs)}
                    highlights={lessonHighlights}
                    colour={colour}
                    canHighlight={canHighlight}
                    onHighlight={onHighlight}
                    onNote={onNote}
                    onRecolour={onRecolour}
                    onRemove={onRemove}
                    lessonTitle={lesson.title}
                    empty={<p className="text-sm text-faint">{canManage ? 'This lesson has no content yet. Choose Edit to write it.' : 'This lesson has no content yet.'}</p>}
                  />
                )}
              </ChapterHighlighting>
              {lesson.visual && <LearningVisual visual={lesson.visual} />}
              {lesson.selfCheck && <QuickCheck check={lesson.selfCheck} />}

              {(lesson.resources.length > 0 || (canManage && !readOnly)) && (
                <section className="mt-8 border-t border-line pt-5" aria-labelledby="lesson-resources">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h2 id="lesson-resources" className="text-sm font-semibold text-ink">Attachments and links</h2>
                    {canManage && !readOnly && <Button variant="ghost" size="sm" icon={Plus} className="no-print" onClick={() => setDialog('resource')}>Add</Button>}
                  </div>
                  {lesson.resources.length === 0 ? <p className="text-sm text-faint">Nothing attached.</p> : (
                    <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2">
                      {lesson.resources.map((r) => <ResourceItem key={r.id} resource={r} canManage={canManage} classId={cls.id} teacherId={cls.teacher?.id} />)}
                    </ul>
                  )}
                </section>
              )}
            </div>
          </Card>

          <nav className="no-print mt-4 flex flex-wrap items-center justify-between gap-3" aria-label="Chapter navigation">
            {lesson.previous ? <Button variant="secondary" icon={ArrowLeft} to={`${base}/modules/${mod.id}?lesson=${lesson.previous.id}`} className="max-w-[45%]"><span className="truncate">{lesson.previous.title}</span></Button> : <span />}
            {!canManage && (
              lesson.completed
                ? <span className="order-first flex w-full items-center justify-center gap-3 text-sm font-medium text-ok sm:order-none sm:w-auto"><CheckCircle2 className="size-5" aria-hidden="true" />Completed<button type="button" onClick={() => complete.mutate(false)} className="inline-flex items-center gap-1 text-xs font-medium text-faint hover:text-ink"><Undo2 className="size-3.5" aria-hidden="true" />Undo</button></span>
                : <Button icon={CheckCircle2} loading={complete.isPending} onClick={() => complete.mutate(true)} className="order-first w-full sm:order-none sm:w-auto">Mark as completed</Button>
            )}
            {lesson.next
              ? lesson.next.locked && !canManage
                ? <span className="flex items-center gap-1.5 text-[13px] text-faint"><Lock className="size-4" aria-hidden="true" />Complete this lesson to unlock the next one</span>
                : <Button variant={lesson.completed || canManage ? 'primary' : 'secondary'} to={`${base}/modules/${mod.id}?lesson=${lesson.next.id}`} className="max-w-[45%]"><span className="truncate">{lesson.next.title}</span><ArrowRight className="size-4 shrink-0" aria-hidden="true" /></Button>
              : <Button variant="secondary" to={`${base}/modules`}>Back to all lessons</Button>}
            <p id={`lesson-page-turn-help-${lessonId}`} className="order-last basis-full text-center text-xs text-faint">Swipe left or right, use a horizontal trackpad gesture, focus the reader and press ← / →, or use the lesson buttons.</p>
          </nav>

          {!lesson.next && (canManage || lesson.studyCoachReady) && (
            <StudyCoachPanel key={lesson.moduleId} lessonId={lesson.id} lessonTitle={lesson.moduleTitle} canManage={canManage} enabledForStudents={lesson.aiStudyCoachEnabled} />
          )}

          {dialog === 'resource' && <ResourceDialog classId={cls.id} teacherId={cls.teacher?.id} placement={{ moduleId: mod.id, lessonId }} onClose={() => setDialog(null)} />}
          <PostToClassesModal
            open={dialog === 'post'}
            onClose={() => setDialog(null)}
            title={`Post “${lesson.title}” to other classes`}
            excludeClassId={cls.id}
            teacherId={cls.teacher?.id}
            defaultStatus={lesson.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT'}
            hint={`Copies this lesson and its attachments into “${mod.title}” in each selected class (creating the module if needed).`}
            onSubmit={({ targetClassIds, status }) => api.post(`/lessons/${lesson.id}/copy`, { targetClassIds, status })}
          />
          {dialog === 'new-assignment' && (
            <AssignmentDialog
              initialModuleId={mod.id}
              initialLessonId={lesson.id}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog === 'assignment' && (
            <AssignmentDraftDialog
              source={{ title: lesson.title, instructionsHtml: lesson.contentHtml ?? '' }}
              sourceNumber={chapterIndex + 1}
              moduleTitle={mod.title}
              classes={[cls]}
              defaultClassId={cls.id}
              moduleId={mod.id}
              moduleClassId={cls.id}
              lessonId={lesson.id}
              sourceLabel="lesson"
              onClose={() => setDialog(null)}
              onCreated={(assignment, classId, withRubric) => {
                setDialog(null);
                setAssignmentNotice({ ...assignment, classId, withRubric, countedInGradebook: Boolean(assignment.gradeCategory) });
              }}
            />
          )}
          {dialog === 'quiz' && (
            <QuizDialog
              initialModuleId={mod.id}
              initialLessonId={lesson.id}
              onClose={() => setDialog(null)}
              onSaved={(quiz) => navigate(`${base}/quizzes/${quiz.id}`)}
            />
          )}
          <ConfirmDialog open={dialog === 'delete'} onClose={() => setDialog(null)} onConfirm={() => remove.mutate()} loading={remove.isPending} title={`Delete “${lesson.title}”?`} confirmLabel="Delete lesson">
            The lesson is removed for everyone, together with students’ completion marks for it.
          </ConfirmDialog>
        </article>
      )}
    </QueryState>
  );
}

function LessonEditor({ mod, lesson, onDone }) {
  const { cls } = useClass();
  const client = useQueryClient();
  const [values, setValues] = useState({
    title: lesson?.title ?? '', kind: lesson?.kind ?? 'LESSON', estimatedMinutes: lesson?.estimatedMinutes ?? '', status: lesson?.status ?? 'PUBLISHED',
    prerequisiteLessonId: lesson?.prerequisiteLessonId ?? '', objectives: (lesson?.objectives ?? []).join('\n'), contentHtml: lesson?.contentHtml ?? '',
    visual: lesson?.visual ?? null, selfCheck: lesson?.selfCheck ?? null,
  });
  const [targetClassIds, setTargetClassIds] = useState([]);
  const [errors, setErrors] = useState({});
  const [dirty, setDirty] = useState(false);
  const set = (name, value) => { setValues((v) => ({ ...v, [name]: value })); setDirty(true); };
  const setLearningFeatures = (patch) => { setValues((v) => ({ ...v, ...patch })); setDirty(true); };

  // Do not lose a half-written lesson to an accidental tab close.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useAction(() => {
    const body = {
      title: values.title.trim(), kind: values.kind, status: values.status, contentHtml: values.contentHtml,
      visual: values.visual, selfCheck: values.selfCheck,
      estimatedMinutes: values.estimatedMinutes === '' ? null : Number(values.estimatedMinutes),
      prerequisiteLessonId: values.prerequisiteLessonId || null,
      objectives: values.objectives.split('\n').map((o) => o.trim()).filter(Boolean),
      ...(lesson ? {} : { targetClassIds }),
    };
    return lesson ? api.patch(`/lessons/${lesson.id}`, body) : api.post(`/modules/${mod.id}/lessons`, body);
  }, {
    invalidate: [['class', cls.id]],
    success: lesson
      ? 'Lesson saved.'
      : targetClassIds.length > 0
        ? `Lesson added to ${targetClassIds.length + 1} classes.`
        : 'Lesson added.',
    onSuccess: (saved) => {
      for (const id of targetClassIds) client.invalidateQueries({ queryKey: ['class', id] });
      setDirty(false);
      onDone(saved);
    },
    onError: (err) => { if (err.fields) { setErrors(err.fields); return true; } return false; },
  });

  const exportModule = (format) => {
    const includeUnsaved = dirty || !lesson;
    const body = includeUnsaved ? {
      draftLesson: {
        id: lesson?.id ?? null,
        title: values.title.trim() || 'Untitled lesson',
        kind: values.kind,
        status: values.status,
        estimatedMinutes: values.estimatedMinutes === '' ? null : Number(values.estimatedMinutes),
        objectives: values.objectives.split('\n').map((o) => o.trim()).filter(Boolean),
        contentHtml: values.contentHtml,
        visual: values.visual,
        selfCheck: values.selfCheck,
      },
    } : undefined;
    return downloadModuleDocument({ path: `/modules/${mod.id}/export`, body, format, title: mod.title });
  };

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{lesson ? 'Edit lesson' : 'New lesson'}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ModuleExportMenu
            label="Download module"
            size="md"
            variant="ghost"
            onExport={exportModule}
            title="Download the whole module including your current edits"
          />
          <Button variant="secondary" onClick={() => onDone(null)}>Cancel</Button>
          <Button icon={Save} loading={save.isPending} disabled={!values.title.trim()} onClick={() => save.mutate()}>Save lesson</Button>
        </div>
      </div>
      {mod.status !== 'PUBLISHED' && <Alert tone="info" className="mb-4">This module is not published yet, so students cannot see its lessons.</Alert>}
      <div className="space-y-4">
        <Field label="Title" required error={errors.title}><Input value={values.title} onChange={(e) => set('title', e.target.value)} maxLength={200} placeholder="e.g. Binary and decimal number systems" data-autofocus /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Type" error={errors.kind}>
            <Select value={values.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(LESSON_KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select>
          </Field>
          <Field label="Reading time" optional error={errors.estimatedMinutes}>
            <div className="relative"><Input type="number" min="1" max="600" value={values.estimatedMinutes} onChange={(e) => set('estimatedMinutes', e.target.value)} className="pr-12" /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-faint">min</span></div>
          </Field>
          <Field label="Unlocks after" optional error={errors.prerequisiteLessonId}>
            <Select value={values.prerequisiteLessonId} onChange={(e) => set('prerequisiteLessonId', e.target.value)}>
              <option value="">No prerequisite</option>
              {mod.lessons.filter((l) => l.id !== lesson?.id).map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Content" error={errors.contentHtml}>
          <LazyEditor value={values.contentHtml} onChange={(html) => set('contentHtml', html)} placeholder="Write the lesson. Use headings to organise it, and add pictures, videos or tables from the toolbar." minHeight={360} ariaLabel="Lesson content" />
        </Field>
        <LearningFeaturesEditor
          visual={values.visual}
          selfCheck={values.selfCheck}
          onChange={setLearningFeatures}
          lessonContext={{ title: values.title, contentHtml: values.contentHtml, moduleTitle: mod.title }}
        />
        <Field label="Learning objectives" optional hint="One per line." error={errors.objectives}><Textarea rows={3} value={values.objectives} onChange={(e) => set('objectives', e.target.value)} /></Field>
        <Field label="Visibility">
          <Segmented label="Lesson visibility" value={values.status} onChange={(s) => set('status', s)} options={[{ value: 'DRAFT', label: 'Draft' }, { value: 'PUBLISHED', label: 'Published' }]} />
        </Field>
        {!lesson && (
          <AlsoPostToClasses
            excludeClassId={cls.id}
            teacherId={cls.teacher?.id}
            value={targetClassIds}
            onChange={setTargetClassIds}
            hint={`Added to a module named “${mod.title}” in each selected class (created automatically if that class does not have one yet).`}
          />
        )}
      </div>
      <div className="mt-5 flex justify-end gap-2 border-t border-line pt-4">
        <Button variant="secondary" onClick={() => onDone(null)}>Cancel</Button>
        <Button icon={Save} loading={save.isPending} disabled={!values.title.trim()} onClick={() => save.mutate()}>Save lesson</Button>
      </div>
    </Card>
  );
}

export function StudyCoachPanel({ lessonId, lessonTitle, canManage, enabledForStudents }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('summary');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [data, setData] = useState({});
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [answers, setAnswers] = useState({});
  const [checked, setChecked] = useState(false);

  if (!canManage && !enabledForStudents) {
    return (
      <section data-study-coach data-no-page-turn tabIndex={0} aria-label="Module Study Coach" className="no-print mt-8 rounded-2xl border border-line bg-surface p-4">
        <h2 className="flex items-center gap-2 font-semibold text-ink"><Sparkles className="size-4 text-brand" aria-hidden="true" />Study Coach</h2>
        <p className="mt-2 text-sm text-soft">You have completed this module. Ask your teacher to enable Study Coach in Class Settings to unlock module takeaways, flashcards, and practice questions.</p>
      </section>
    );
  }

  const loadMode = async (mode, extra = {}) => {
    setTab(mode);
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/lessons/${lessonId}/study-coach`, { mode, ...extra });
      setData((prev) => ({ ...prev, [mode]: res }));
      if (mode === 'flashcards') {
        setCardIndex(0);
        setFlipped(false);
      }
      if (mode === 'practice') {
        setAnswers({});
        setChecked(false);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openPanel = () => {
    const next = !open;
    setOpen(next);
    if (next && tab !== 'explain' && !data[tab] && !busy) loadMode(tab);
  };

  const summary = data.summary;
  const cards = data.flashcards?.cards ?? [];
  const activeCard = cards[cardIndex];
  const practiceQuestions = data.practice?.questions ?? [];
  const explain = data.explain;

  return (
    <section data-study-coach data-no-page-turn tabIndex={0} className="no-print mt-8 rounded-2xl border border-brand/25 bg-brand-soft/35 p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" aria-label="Module Study Coach">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Sparkles className="size-4 text-brand" aria-hidden="true" />
            Study Coach
            {canManage && <Badge tone="warn">Teacher preview</Badge>}
          </p>
          <p className="text-xs text-soft">
            {canManage && !enabledForStudents
              ? 'Review all chapters in this module. Turn on “Enable AI Study Coach for students” in Class Settings to share this with enrolled students.'
              : 'Review the entire module with key takeaways, flashcards from each chapter, and a no-pressure practice check. Your answers do not affect your grade.'}
          </p>
        </div>
        <Button size="sm" variant={open ? 'secondary' : 'primary'} icon={Sparkles} onClick={openPanel} aria-expanded={open}>
          {open ? 'Hide Study Coach' : 'Review this module'}
        </Button>
      </div>

      {open && (
        <div className="mt-4 space-y-4 border-t border-brand/15 pt-4">
          <div className="flex flex-wrap gap-2">
            {[
              ['summary', 'Key takeaways'],
              ['flashcards', 'Flashcards'],
              ['practice', 'Quick check'],
              ['explain', 'Ask about this module'],
            ].map(([mode, label]) => (
              <Button
                key={mode}
                size="sm"
                variant={tab === mode ? 'primary' : 'secondary'}
                disabled={busy}
                onClick={() => {
                  setTab(mode);
                  setError(null);
                  if (mode !== 'explain' && !data[mode]) loadMode(mode);
                }}
              >
                {label}
              </Button>
            ))}
          </div>

          {error && <Alert tone="bad">{error} <Button size="sm" variant="secondary" disabled={busy} onClick={() => loadMode(tab, tab === 'explain' ? { question } : {})}>Try again</Button></Alert>}
          {busy && <p className="text-sm text-soft" role="status">Preparing study material…</p>}

          {tab === 'summary' && summary && !busy && (
            <div className="space-y-3 rounded-xl border border-line bg-surface p-4 text-sm">
              <p className="font-medium text-ink">{summary.summary}</p>
              {summary.takeaways?.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">Key takeaways</p>
                  <ul className="list-disc space-y-1 pl-5 text-soft">
                    {summary.takeaways.map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                </div>
              )}
              {!summary.chapters?.length && summary.keyTerms?.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">Key terms</p>
                  <dl className="grid gap-2 sm:grid-cols-2">
                    {summary.keyTerms.map((k, i) => (
                      <div key={i} className="rounded-lg bg-raised/70 p-2.5">
                        <dt className="font-semibold text-ink">{k.term}</dt>
                        <dd className="text-xs text-soft">{k.definition}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
              {summary.objectives?.length > 0 && (
                <div className="rounded-xl bg-brand-soft/40 p-4">
                  <h3 className="mb-2 font-semibold text-ink">Your learning goals</h3>
                  <ul className="list-disc space-y-1 pl-5 text-soft">{summary.objectives.map((goal, index) => <li key={index}>{goal}</li>)}</ul>
                </div>
              )}
              {summary.chapters?.map((chapter, index) => (
                <section key={index} className="rounded-xl border border-line p-4">
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand">Chapter {index + 1}</p>
                  <h3 className="mb-3 font-semibold text-ink">{chapter.title}</h3>
                  <ul className="list-disc space-y-2 pl-5 text-soft">{chapter.takeaways.map((point, i) => <li key={i}>{point}</li>)}</ul>
                  {chapter.keyTerms.length > 0 && <dl className="mt-4 space-y-2 border-t border-line pt-3">{chapter.keyTerms.map((term, i) => (
                    <div key={i}><dt className="font-medium text-ink">{term.term}</dt><dd className="text-soft">{term.definition}</dd></div>
                  ))}</dl>}
                </section>
              ))}
              {summary.pitfall && <Alert tone="info" title="Common pitfall to watch out for">{summary.pitfall}</Alert>}
            </div>
          )}

          {tab === 'flashcards' && !busy && !error && data.flashcards && (
            cards.length === 0 ? (
              <p className="text-sm text-soft">Not enough structured definitions or key facts in this module for flashcards yet.</p>
            ) : (
              <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-6">
                <div className="flex items-center justify-between gap-3">
                  <p className="flex items-center gap-2 text-sm font-semibold text-ink"><Layers className="size-4 text-brand" aria-hidden="true" />Recall practice</p>
                  <span className="text-xs tabular-nums text-soft" role="status">Card {cardIndex + 1} of {cards.length}</span>
                </div>
                <ProgressBar value={((cardIndex + 1) / cards.length) * 100} label="Flashcard position" />
                <p className="text-center text-xs text-soft">{activeCard?.hint || lessonTitle}</p>
                <button
                  key={cardIndex}
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  aria-label={flipped ? `Answer: ${activeCard?.back}. Activate to see question.` : `Question: ${activeCard?.front}. Activate to reveal answer.`}
                  aria-pressed={flipped}
                  className="coach-flashcard w-full rounded-2xl text-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
                  data-flipped={flipped}
                >
                  <span className="coach-flashcard-inner">
                    <span className="coach-flashcard-face rounded-2xl border border-brand/25 bg-brand-soft/40 p-6 sm:p-8" aria-hidden={flipped}>
                      {!flipped && <>
                        <span className="mb-5 text-xs font-semibold uppercase tracking-widest text-brand">Question</span>
                        <span className="max-w-xl whitespace-pre-wrap break-words text-lg font-semibold leading-relaxed text-ink sm:text-xl">{activeCard?.front}</span>
                        <span className="mt-6 text-xs text-soft">Think of your answer, then tap to reveal</span>
                      </>}
                    </span>
                    <span className="coach-flashcard-face coach-flashcard-back rounded-2xl border border-brand/30 bg-raised p-6 sm:p-8" aria-hidden={!flipped}>
                      {flipped && <>
                        <span className="mb-5 text-xs font-semibold uppercase tracking-widest text-brand">Answer</span>
                        <span className="max-w-xl whitespace-pre-wrap break-words text-base leading-relaxed text-ink sm:text-lg">{activeCard?.back}</span>
                        <span className="mt-6 text-xs text-soft">Tap to return to the question</span>
                      </>}
                    </span>
                  </span>
                </button>
                <div className="flex items-center justify-between gap-2">
                  <Button size="sm" variant="secondary" disabled={cardIndex === 0} onClick={() => { setCardIndex((i) => i - 1); setFlipped(false); }}>Previous</Button>
                  <Button size="sm" variant="primary" icon={RotateCcw} onClick={() => setFlipped((f) => !f)}>{flipped ? 'Show question' : 'Reveal answer'}</Button>
                  <Button size="sm" variant="secondary" disabled={cardIndex >= cards.length - 1} onClick={() => { setCardIndex((i) => i + 1); setFlipped(false); }}>Next</Button>
                </div>
                <p className="text-center text-xs text-faint">No grades, no pressure. Try recalling each answer before revealing it.</p>
              </div>
            )
          )}

          {tab === 'practice' && !busy && (
            practiceQuestions.length === 0 ? (
              <p className="text-sm text-soft">Not enough facts in this module to generate self-check questions yet.</p>
            ) : (
              <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-faint">Ungraded self-check for “{lessonTitle}”</p>
                  <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => loadMode('practice')}>Restart check</Button>
                </div>
                <ol className="space-y-3">
                  {practiceQuestions.map((q, idx) => {
                    const userVal = answers[idx];
                    const isMcq = q.type === 'MULTIPLE_CHOICE' || q.type === 'TRUE_FALSE';
                    const correctChoiceIdx = Array.isArray(q.choices) ? q.choices.findIndex((c) => c.isCorrect) : -1;
                    const accepted = q.answerKey?.accepted ?? (Array.isArray(q.answerKey?.blanks) ? q.answerKey.blanks[0] : []);
                    const expectedText = Array.isArray(accepted) ? accepted[0] : '';
                    const isCorrect = checked && (isMcq
                      ? userVal !== undefined && Number(userVal) === correctChoiceIdx
                      : (Array.isArray(accepted) ? accepted : []).some((value) => String(userVal ?? '').trim().toLowerCase() === String(value).trim().toLowerCase()));

                    return (
                      <li key={idx} className="rounded-xl border border-line p-3 text-sm">
                        <p className="font-medium text-ink">{idx + 1}. {q.text}</p>
                        {isMcq && Array.isArray(q.choices) ? (
                          <div className="mt-2 space-y-1.5">
                            {q.choices.map((ch, cIdx) => (
                              <label key={cIdx} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px]', userVal !== undefined && Number(userVal) === cIdx ? 'border-brand bg-brand-soft/40' : 'border-line')}>
                                <input
                                  type="radio"
                                  name={`coach-${lessonId}-q-${idx}`}
                                  disabled={checked}
                                  checked={userVal !== undefined && Number(userVal) === cIdx}
                                  onChange={() => setAnswers((a) => ({ ...a, [idx]: cIdx }))}
                                />
                                <span>{ch.text}</span>
                              </label>
                            ))}
                          </div>
                        ) : (
                          <Input
                            className="mt-2"
                            disabled={checked}
                            value={userVal ?? ''}
                            onChange={(e) => setAnswers((a) => ({ ...a, [idx]: e.target.value }))}
                            aria-label={`Answer to question ${idx + 1}`}
                            placeholder="Type your answer…"
                          />
                        )}
                        {checked && (
                          <p className={cn('mt-2 text-xs font-medium', isCorrect ? 'text-ok' : 'text-bad')}>
                            {isCorrect ? 'Correct! ' : `Suggested answer: ${isMcq ? (q.choices?.[correctChoiceIdx]?.text ?? '') : expectedText}. `}
                            {q.explanation && <span className="font-normal text-soft">{q.explanation}</span>}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <div className="flex justify-end gap-2">
                  {checked ? (
                    <Button size="sm" variant="secondary" onClick={() => { setAnswers({}); setChecked(false); }}>Try again</Button>
                  ) : (
                    <Button size="sm" disabled={practiceQuestions.some((_, idx) => answers[idx] === undefined || String(answers[idx]).trim() === '')} onClick={() => setChecked(true)}>Check answers</Button>
                  )}
                </div>
              </div>
            )
          )}

          {tab === 'explain' && (
            <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (question.trim().length >= 2) loadMode('explain', { question: question.trim() });
                }}
                className="flex flex-wrap gap-2"
              >
                <Input
                  className="min-w-0 flex-1"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  maxLength={600}
                  placeholder={`Ask a question about “${lessonTitle}”…`}
                />
                <Button type="submit" size="sm" icon={HelpCircle} loading={busy} disabled={question.trim().length < 2}>Ask</Button>
              </form>
              {explain && !busy && (
                <div className="space-y-2 rounded-lg bg-raised/70 p-3 text-sm">
                  <p className="font-medium text-ink">{explain.answer}</p>
                  {explain.keyPoints?.length > 1 && (
                    <ul className="list-disc space-y-1 pl-5 text-xs text-soft">
                      {explain.keyPoints.slice(1).map((pt, i) => <li key={i}>{pt}</li>)}
                    </ul>
                  )}
                  {explain.tip && <p className="text-xs text-faint">Tip: {explain.tip}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
