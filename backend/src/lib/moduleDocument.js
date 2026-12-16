// Renders a learning module (saved class module, in-progress draft, or AI studio draft)
// as a textbook-styled PDF (pdfkit) or Word document (.docx via docx).
//
// Both formats share the same Discenda visual identity (indigo #4f46e5 accent, serif body prose
// paired with crisp sans-serif headings/chrome, monospace code blocks, cover page with metadata,
// learning objectives, table of contents, chapter banners, real tables, callouts, visual pathway
// diagrams, quick checks with answer keys, practice activities, assessment drafts, and references).
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { Parser } from 'htmlparser2';
import PDFDocument from 'pdfkit';
import { drawVisualGuidePdf, renderVisualGuideDocx } from './moduleVisualExport.js';
import { plainText } from './sanitize.js';
import { normalizeVisual } from './visuals.js';

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const KIND_LABELS = {
  LESSON: 'Lesson',
  ACTIVITY: 'Activity',
  ASSESSMENT: 'Assessment',
  SUMMARY: 'Summary',
  REFERENCE: 'Reference',
};

const QUESTION_TYPE_LABELS = {
  MULTIPLE_CHOICE: 'Multiple choice',
  MULTIPLE_RESPONSE: 'Multiple response',
  TRUE_FALSE: 'True or false',
  IDENTIFICATION: 'Identification',
  SHORT_ANSWER: 'Short answer',
  FILL_BLANKS: 'Fill in the blanks',
  MATCHING: 'Matching',
  ORDERING: 'Ordering',
  ESSAY: 'Essay',
};

const STATUS_BADGES = {
  DRAFT: { label: 'Draft', fg: '92400E', bg: 'FEF3C7', border: 'FCD34D' },
  SCHEDULED: { label: 'Scheduled', fg: '0B6AA2', bg: 'E2F1FB', border: 'BAE6FD' },
  PUBLISHED: { label: 'Published', fg: '15803D', bg: 'E6F6EC', border: 'BBF7D0' },
  AI_DRAFT: { label: 'AI draft · Review before use', fg: '92400E', bg: 'FEF3C7', border: 'FCD34D' },
  AI_APPROVED: { label: 'AI draft · Approved', fg: '15803D', bg: 'E6F6EC', border: 'BBF7D0' },
  AI_REJECTED: { label: 'Discarded draft', fg: '626A82', bg: 'F0F2F8', border: 'CDD2E0' },
};

const PALETTE = {
  brand: '4F46E5',
  brandDark: '3730A3',
  brandSoft: 'EEF0FF',
  brandTint: 'F7F8FF',
  brandBorder: 'C7D2FE',
  ink: '161929',
  soft: '4A5170',
  faint: '626A82',
  white: 'FFFFFF',
  raised: 'F4F5FA',
  zebra: 'F9FAFC',
  line: 'E2E5EE',
  lineStrong: 'CDD2E0',
  codeBg: '151826',
  codeHeader: '1D2133',
  codeText: 'E6E8F2',
  codeMuted: '9CA3AF',
  codeBorder: '292E44',
  inlineCodeBg: 'F0F2F8',
  warnFg: '92400E',
  warnBg: 'FEF3C7',
  warnBorder: 'FCD34D',
  okFg: '15803D',
  okBg: 'E6F6EC',
  okBorder: 'BBF7D0',
  markBg: 'FEF08A',
};

const hex = (c) => `#${c}`;
const shade = (fill) => ({ type: ShadingType.CLEAR, color: 'auto', fill });
const border = (color, size = 4, style = BorderStyle.SINGLE) => ({ style, size, color });
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'auto' };
const allBorders = (color, size = 4) => ({ top: border(color, size), bottom: border(color, size), left: border(color, size), right: border(color, size) });
const noBorders = () => ({ top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER });

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const LOCAL_FILE_IMG = /^\/api\/files\/([a-zA-Z0-9_-]{8,64})\/view(?:\?.*)?$/;

const cleanStr = (value, max = 4000) => {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, max);
};

const kindLabel = (kind) => KIND_LABELS[String(kind ?? 'LESSON').toUpperCase()] ?? 'Lesson';

function formatDuration(minutes) {
  const total = Math.round(Number(minutes) || 0);
  if (total <= 0) return '';
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function plural(n, singular, many = `${singular}s`) {
  return `${n} ${n === 1 ? singular : many}`;
}

function formatDate(date) {
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(date ?? new Date());
  } catch {
    return '';
  }
}

function normalizeSelfCheck(check) {
  if (!check || typeof check !== 'object') return null;
  const prompt = cleanStr(check.prompt, 600);
  const options = Array.isArray(check.options)
    ? check.options.map((o) => cleanStr(String(o ?? ''), 260)).filter(Boolean).slice(0, 5)
    : [];
  if (!prompt || options.length < 2) return null;
  const idx = Number.isInteger(check.correctIndex) && check.correctIndex >= 0 && check.correctIndex < options.length ? check.correctIndex : 0;
  return {
    prompt,
    options,
    correctIndex: idx,
    explanation: cleanStr(check.explanation, 900),
  };
}

function normalizeResources(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({
      title: cleanStr(r.title || r.file?.name || r.file?.originalName || r.url, 200) || 'Attachment',
      type: String(r.type ?? 'FILE').toUpperCase(),
      url: r.type === 'FILE' ? null : (SAFE_LINK.test(r.url ?? '') ? r.url : null),
      fileName: cleanStr(r.file?.name || r.file?.originalName, 200) || null,
    }))
    .slice(0, 40);
}

/** Normalize a module input object into a clean structure consumed by PDF & DOCX builders. */
export function normalizeModuleDoc(input = {}) {
  const title = cleanStr(input.title, 200) || 'Untitled module';
  const status = STATUS_BADGES[input.status] ? input.status : 'DRAFT';
  const chapters = (Array.isArray(input.chapters) ? input.chapters : [])
    .filter((ch) => ch && typeof ch === 'object')
    .slice(0, 40)
    .map((ch, idx) => ({
      number: idx + 1,
      title: cleanStr(ch.title, 200) || `Chapter ${idx + 1}`,
      kind: String(ch.kind ?? 'LESSON').toUpperCase(),
      estimatedMinutes: Number.isFinite(Number(ch.estimatedMinutes)) && Number(ch.estimatedMinutes) > 0 ? Math.min(600, Math.round(Number(ch.estimatedMinutes))) : null,
      status: ch.status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED',
      objectives: (Array.isArray(ch.objectives) ? ch.objectives : []).map((o) => cleanStr(String(o ?? ''), 300)).filter(Boolean).slice(0, 20),
      contentHtml: typeof ch.contentHtml === 'string' ? ch.contentHtml : '',
      visual: normalizeVisual(ch.visual),
      selfCheck: normalizeSelfCheck(ch.selfCheck),
      resources: normalizeResources(ch.resources),
    }));

  const activities = (Array.isArray(input.activities) ? input.activities : [])
    .filter((a) => a && typeof a === 'object' && (cleanStr(a.title) || cleanStr(a.instructions)))
    .slice(0, 15)
    .map((a, idx) => ({
      title: cleanStr(a.title, 200) || `Activity ${idx + 1}`,
      instructions: cleanStr(a.instructions, 4000),
    }));

  const assessment = Array.isArray(input.assessment) ? input.assessment.filter((q) => q && typeof q === 'object').slice(0, 40) : [];
  const references = (Array.isArray(input.references) ? input.references : []).map((r) => cleanStr(String(r ?? ''), 400)).filter(Boolean).slice(0, 30);
  const objectives = (Array.isArray(input.objectives) ? input.objectives : []).map((o) => cleanStr(String(o ?? ''), 300)).filter(Boolean).slice(0, 20);
  const resources = normalizeResources(input.resources);
  const totalMinutes = chapters.reduce((sum, ch) => sum + (ch.estimatedMinutes || 0), 0);

  let notice = cleanStr(input.notice, 400);
  if (!notice) {
    if (status === 'AI_DRAFT') notice = 'AI-assisted draft — review and verify all facts, examples, computations, and references before sharing with students.';
    else if (status === 'DRAFT') notice = 'Draft copy — this module is unpublished and hidden from students until you publish it.';
    else if (status === 'SCHEDULED') notice = 'Scheduled module — students will see this module once its scheduled publish time arrives.';
  }

  const courseSummary = [
    cleanStr(input.courseCode, 40),
    cleanStr(input.courseTitle, 160),
  ].filter(Boolean).join(' — ');

  return {
    title,
    overview: cleanStr(input.overview ?? input.description, 3000),
    objectives,
    status,
    source: input.source === 'AI' ? 'AI' : 'MANUAL',
    institution: cleanStr(input.institution, 160),
    courseCode: cleanStr(input.courseCode, 40),
    courseTitle: cleanStr(input.courseTitle, 160),
    courseSummary,
    section: cleanStr(input.section, 60),
    term: cleanStr(input.term, 100),
    instructor: cleanStr(input.instructor, 120),
    topic: cleanStr(input.topic, 300),
    model: cleanStr(input.model, 100),
    generatedAt: input.generatedAt instanceof Date ? input.generatedAt : new Date(),
    includeAnswers: input.includeAnswers !== false,
    totalMinutes,
    chapters,
    activities,
    assessment,
    resources,
    references,
    notice,
    footer: cleanStr(input.footer, 200) || (status === 'AI_DRAFT'
      ? 'AI-assisted draft · Verify before using with students'
      : [cleanStr(input.institution, 80) || 'Discenda', status === 'DRAFT' ? 'Draft' : 'Learning Module'].filter(Boolean).join(' · ')),
  };
}

/** Build a normalized ModuleDoc from a LearningModule + class context + full lessons. */
export function moduleFromLearningModule({ mod, cls, schoolName, instructorName, lessons = [], resources = [], includeAnswers = true }) {
  const term = [cls?.semester?.name, cls?.semester?.academicYear?.name].filter(Boolean).join(' · ');
  return normalizeModuleDoc({
    title: mod.title,
    overview: mod.description ?? '',
    objectives: Array.isArray(mod.objectives) ? mod.objectives : [],
    status: mod.status,
    source: mod.source,
    institution: schoolName ?? '',
    courseCode: cls?.course?.code ?? '',
    courseTitle: cls?.course?.title ?? '',
    section: cls?.section?.name ?? '',
    term,
    instructor: instructorName ?? '',
    includeAnswers,
    chapters: lessons.map((l) => ({
      title: l.title,
      kind: l.kind,
      estimatedMinutes: l.estimatedMinutes,
      status: l.status,
      objectives: Array.isArray(l.objectives) ? l.objectives : [],
      contentHtml: l.contentHtml ?? '',
      visual: l.visual ?? null,
      selfCheck: l.selfCheck ?? null,
      resources: l.resources ?? [],
    })),
    resources,
  });
}

/** Build a normalized ModuleDoc from an AI Studio module draft. */
export function moduleFromAiDraft({ content, reviewStatus, model, topic, cls, schoolName, instructorName, includeAnswers = true }) {
  const c = content && typeof content === 'object' ? content : {};
  const status = reviewStatus === 'APPROVED' ? 'AI_APPROVED' : reviewStatus === 'REJECTED' ? 'AI_REJECTED' : 'AI_DRAFT';
  const term = [cls?.semester?.name, cls?.semester?.academicYear?.name].filter(Boolean).join(' · ');
  return normalizeModuleDoc({
    title: c.title || topic || 'Learning module',
    overview: c.overview ?? '',
    objectives: Array.isArray(c.objectives) ? c.objectives : [],
    status,
    source: 'AI',
    institution: schoolName ?? '',
    courseCode: cls?.course?.code ?? '',
    courseTitle: cls?.course?.title ?? '',
    section: cls?.section?.name ?? '',
    term,
    instructor: instructorName ?? '',
    topic: topic ?? '',
    model: model ?? '',
    includeAnswers,
    chapters: (Array.isArray(c.lessons) ? c.lessons : []).map((l) => ({
      title: l.title,
      kind: l.kind,
      estimatedMinutes: l.estimatedMinutes,
      status: 'DRAFT',
      objectives: Array.isArray(l.objectives) ? l.objectives : [],
      contentHtml: l.contentHtml ?? '',
      visual: l.visual ?? null,
      selfCheck: l.selfCheck ?? null,
      resources: [],
    })),
    activities: c.activities ?? [],
    assessment: c.assessment ?? [],
    references: c.references ?? [],
  });
}

// ── Rich HTML parser (preserves inline formatting, nested lists, tables, callouts, code, media) ──
const IGNORE_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math']);

function extractLanguage(attribs) {
  const cls = String(attribs?.class ?? '');
  const m = /\blanguage-([a-z0-9+#-]+)\b/i.exec(cls);
  if (!m) return '';
  const lang = m[1].toLowerCase();
  const pretty = { js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript', py: 'Python', python: 'Python', cpp: 'C++', csharp: 'C#', cs: 'C#', html: 'HTML', css: 'CSS', sql: 'SQL', json: 'JSON', bash: 'Bash', sh: 'Shell', java: 'Java', php: 'PHP', c: 'C' };
  return pretty[lang] ?? m[1].toUpperCase();
}

function collapseRuns(rawRuns) {
  const merged = [];
  for (const run of rawRuns) {
    if (!run || !run.text) continue;
    const prev = merged[merged.length - 1];
    if (
      prev
      && Boolean(prev.bold) === Boolean(run.bold)
      && Boolean(prev.italic) === Boolean(run.italic)
      && Boolean(prev.underline) === Boolean(run.underline)
      && Boolean(prev.strike) === Boolean(run.strike)
      && Boolean(prev.code) === Boolean(run.code)
      && Boolean(prev.mark) === Boolean(run.mark)
      && Boolean(prev.sup) === Boolean(run.sup)
      && Boolean(prev.sub) === Boolean(run.sub)
      && (prev.link ?? '') === (run.link ?? '')
    ) {
      prev.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  while (merged.length && !merged[0].text.trim() && merged[0].text !== '\n') merged.shift();
  while (merged.length && !merged[merged.length - 1].text.trim() && merged[merged.length - 1].text !== '\n') merged.pop();
  if (merged.length) {
    merged[0] = { ...merged[0], text: merged[0].text.replace(/^[ \t]+/, '') };
    const last = merged.length - 1;
    merged[last] = { ...merged[last], text: merged[last].text.replace(/[ \t]+$/, '') };
  }
  return merged.filter((r) => r.text.length > 0);
}

/**
 * Parse sanitised lesson HTML into rich structured blocks suitable for textbook-styled rendering.
 * @returns {Array<object>}
 */
export function parseRichHtml(html) {
  const root = { kind: 'root', blocks: [] };
  const containers = [root];
  const marks = { bold: 0, italic: 0, underline: 0, strike: 0, code: 0, mark: 0, sup: 0, sub: 0, links: [] };
  const lists = []; // { ordered, count }
  let ignoreDepth = 0;
  let preState = null; // { language, text }
  let activeInline = null; // { type, level?, ordered?, index?, depth?, runs }
  let tableStack = []; // { rows: [], currentRow: null, currentCell: null }

  const topContainer = () => containers[containers.length - 1];
  const currentStyle = () => ({
    bold: marks.bold > 0,
    italic: marks.italic > 0,
    underline: marks.underline > 0,
    strike: marks.strike > 0,
    code: marks.code > 0,
    mark: marks.mark > 0,
    sup: marks.sup > 0,
    sub: marks.sub > 0,
    link: marks.links.length ? marks.links[marks.links.length - 1] : null,
  });

  const pushBlock = (block) => {
    const tbl = tableStack[tableStack.length - 1];
    if (tbl?.currentCell) {
      tbl.currentCell.blocks.push(block);
    } else {
      topContainer().blocks.push(block);
    }
  };

  const flushInline = () => {
    if (!activeInline) return;
    const runs = collapseRuns(activeInline.runs);
    const block = activeInline;
    activeInline = null;
    if (runs.length === 0) return;
    if (block.type === 'heading') pushBlock({ type: 'heading', level: block.level, runs });
    else if (block.type === 'li') pushBlock({ type: 'li', ordered: block.ordered, index: block.index, depth: block.depth, runs });
    else pushBlock({ type: 'p', runs });
  };

  const openInline = (spec) => {
    flushInline();
    activeInline = { ...spec, runs: [] };
  };

  const appendText = (text) => {
    if (!text) return;
    const normalized = text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
    if (!normalized) return;
    if (!activeInline) {
      if (!normalized.trim()) return;
      activeInline = { type: 'p', runs: [] };
    }
    const prev = activeInline.runs[activeInline.runs.length - 1];
    const clean = prev && /[ \t\n]$/.test(prev.text) ? normalized.replace(/^ +/, '') : normalized;
    if (!clean) return;
    activeInline.runs.push({ text: clean, ...currentStyle() });
  };

  const parser = new Parser(
    {
      onopentag(rawName, attribs = {}) {
        const name = rawName.toLowerCase();
        if (ignoreDepth > 0) { ignoreDepth += 1; return; }
        if (IGNORE_TAGS.has(name)) { ignoreDepth = 1; return; }

        if (preState) {
          if (name === 'code' && !preState.language) preState.language = extractLanguage(attribs);
          if (name === 'br') preState.text += '\n';
          return;
        }

        if (name === 'pre') {
          flushInline();
          preState = { language: extractLanguage(attribs), text: '' };
          return;
        }
        if (name === 'blockquote') {
          flushInline();
          const bq = { kind: 'blockquote', blocks: [] };
          containers.push(bq);
          return;
        }
        if (name === 'table') {
          flushInline();
          tableStack.push({ rows: [], currentRow: null, currentCell: null });
          return;
        }
        if (name === 'tr' && tableStack.length) {
          flushInline();
          const tbl = tableStack[tableStack.length - 1];
          tbl.currentRow = { cells: [], isHeader: false };
          tbl.currentCell = null;
          return;
        }
        if ((name === 'th' || name === 'td') && tableStack.length) {
          flushInline();
          const tbl = tableStack[tableStack.length - 1];
          if (!tbl.currentRow) tbl.currentRow = { cells: [], isHeader: false };
          const colspan = Math.max(1, Math.min(8, Number.parseInt(attribs.colspan ?? '1', 10) || 1));
          const isHeader = name === 'th';
          if (isHeader) tbl.currentRow.isHeader = true;
          tbl.currentCell = { isHeader, colspan, blocks: [] };
          return;
        }
        if (name === 'ul') {
          flushInline();
          lists.push({ ordered: false, count: 0 });
          return;
        }
        if (name === 'ol') {
          flushInline();
          const start = Number.parseInt(attribs.start ?? '1', 10);
          lists.push({ ordered: true, count: Number.isFinite(start) && start >= 1 ? start - 1 : 0 });
          return;
        }
        if (name === 'li') {
          const top = lists[lists.length - 1] ?? { ordered: false, count: 0 };
          if (top.ordered) top.count += 1;
          openInline({ type: 'li', ordered: top.ordered, index: top.count, depth: Math.max(0, lists.length - 1) });
          return;
        }
        if (/^h[1-6]$/.test(name)) {
          const level = Math.max(2, Math.min(4, Number(name[1]) === 1 ? 2 : Number(name[1])));
          openInline({ type: 'heading', level });
          return;
        }
        if (name === 'p' || name === 'figcaption') {
          // Keep simple <p> inside <li> inline instead of dropping the bullet marker.
          if (activeInline?.type === 'li' && activeInline.runs.length === 0) return;
          if (activeInline?.type === 'li') { activeInline.runs.push({ text: '\n', ...currentStyle() }); return; }
          openInline({ type: 'p' });
          return;
        }
        if (name === 'div') {
          if (activeInline && activeInline.type !== 'li') flushInline();
          return;
        }
        if (name === 'hr') {
          flushInline();
          pushBlock({ type: 'rule' });
          return;
        }
        if (name === 'br') {
          if (activeInline) activeInline.runs.push({ text: '\n', ...currentStyle() });
          return;
        }
        if (name === 'img') {
          const src = String(attribs.src ?? '').trim();
          const alt = cleanStr(attribs.alt || attribs.title, 200);
          if (src) {
            flushInline();
            pushBlock({ type: 'image', src, alt: alt || 'Lesson figure' });
          }
          return;
        }
        if (name === 'iframe') {
          const src = String(attribs.src ?? '').trim();
          if (SAFE_LINK.test(src)) {
            flushInline();
            pushBlock({ type: 'embed', src, title: cleanStr(attribs.title, 160) || 'Embedded video' });
          }
          return;
        }

        // Inline formatting marks
        if (name === 'strong' || name === 'b') marks.bold += 1;
        else if (name === 'em' || name === 'i') marks.italic += 1;
        else if (name === 'u') marks.underline += 1;
        else if (name === 's' || name === 'del' || name === 'strike') marks.strike += 1;
        else if (name === 'code' || name === 'kbd') marks.code += 1;
        else if (name === 'mark') marks.mark += 1;
        else if (name === 'sup') marks.sup += 1;
        else if (name === 'sub') marks.sub += 1;
        else if (name === 'a') {
          const href = String(attribs.href ?? '').trim();
          marks.links.push(SAFE_LINK.test(href) ? href : '');
        }
      },
      ontext(text) {
        if (ignoreDepth > 0) return;
        if (preState) {
          preState.text += text;
          return;
        }
        appendText(text);
      },
      onclosetag(rawName) {
        const name = rawName.toLowerCase();
        if (ignoreDepth > 0) { ignoreDepth -= 1; return; }

        if (preState) {
          if (name === 'pre') {
            const code = preState.text.replace(/\r\n?/g, '\n').replace(/^\n/, '').replace(/\s+$/, '');
            const language = preState.language;
            preState = null;
            if (code) pushBlock({ type: 'code', language, text: code });
          }
          return;
        }

        if (name === 'strong' || name === 'b') marks.bold = Math.max(0, marks.bold - 1);
        else if (name === 'em' || name === 'i') marks.italic = Math.max(0, marks.italic - 1);
        else if (name === 'u') marks.underline = Math.max(0, marks.underline - 1);
        else if (name === 's' || name === 'del' || name === 'strike') marks.strike = Math.max(0, marks.strike - 1);
        else if (name === 'code' || name === 'kbd') marks.code = Math.max(0, marks.code - 1);
        else if (name === 'mark') marks.mark = Math.max(0, marks.mark - 1);
        else if (name === 'sup') marks.sup = Math.max(0, marks.sup - 1);
        else if (name === 'sub') marks.sub = Math.max(0, marks.sub - 1);
        else if (name === 'a') marks.links.pop();
        else if (name === 'p' && activeInline?.type === 'p') flushInline();
        else if (/^h[1-6]$/.test(name) && activeInline?.type === 'heading') flushInline();
        else if (name === 'li') flushInline();
        else if (name === 'ul' || name === 'ol') { flushInline(); lists.pop(); }
        else if (name === 'div') { if (activeInline?.type !== 'li') flushInline(); }
        else if (name === 'blockquote') {
          flushInline();
          if (containers.length > 1 && topContainer().kind === 'blockquote') {
            const bq = containers.pop();
            if (bq.blocks.length) pushBlock({ type: 'callout', blocks: bq.blocks });
          }
        } else if ((name === 'th' || name === 'td') && tableStack.length) {
          flushInline();
          const tbl = tableStack[tableStack.length - 1];
          if (tbl.currentCell && tbl.currentRow) {
            tbl.currentRow.cells.push(tbl.currentCell);
            tbl.currentCell = null;
          }
        } else if (name === 'tr' && tableStack.length) {
          flushInline();
          const tbl = tableStack[tableStack.length - 1];
          if (tbl.currentCell && tbl.currentRow) {
            tbl.currentRow.cells.push(tbl.currentCell);
            tbl.currentCell = null;
          }
          if (tbl.currentRow && tbl.currentRow.cells.length) tbl.rows.push(tbl.currentRow);
          tbl.currentRow = null;
        } else if (name === 'table' && tableStack.length) {
          flushInline();
          const tbl = tableStack.pop();
          if (tbl.rows.length) pushBlock({ type: 'table', rows: tbl.rows });
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(String(html ?? ''));
  parser.end();
  flushInline();
  return root.blocks;
}

function runsToPlain(runs) {
  return (runs ?? []).map((r) => r.text ?? '').join('');
}

function cellToPlain(cell) {
  return (cell?.blocks ?? [])
    .map((b) => {
      if (b.runs) return runsToPlain(b.runs);
      if (b.text) return b.text;
      if (b.blocks) return b.blocks.map((x) => runsToPlain(x.runs ?? [])).join(' ');
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

// ── Image inspection (PNG / JPEG only, strictly SSRF-safe via injected loader) ──
function inspectImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16 and 20
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { type: 'png', width, height };
  }
  // JPEG: FF D8 ... scan SOF markers
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buffer.readUInt16BE(offset);
      if (len < 2 || offset + len > buffer.length) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        const height = buffer.readUInt16BE(offset + 3);
        const width = buffer.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { type: 'jpg', width, height };
        break;
      }
      offset += len;
    }
  }
  return null;
}

async function resolveImages(blocksList, loadImage, chapters = []) {
  const resolved = new Map();
  if (typeof loadImage !== 'function') return resolved;
  const seen = new Set();
  const walk = (blocks) => {
    for (const b of blocks ?? []) {
      if (b.type === 'image' && b.src && seen.size < 20) seen.add(b.src);
      else if (b.type === 'callout') walk(b.blocks);
      else if (b.type === 'table') {
        for (const r of b.rows) for (const c of r.cells) walk(c.blocks);
      }
    }
  };
  for (const blocks of blocksList) walk(blocks);
  for (const ch of chapters) {
    if (ch?.visual?.type === 'image' && ch.visual.fileId && seen.size < 20) {
      seen.add(`/api/files/${ch.visual.fileId}/view`);
    }
  }
  for (const src of seen) {
    const match = LOCAL_FILE_IMG.exec(src);
    if (!match) continue;
    try {
      const buf = await loadImage(match[1]);
      if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > 4 * 1024 * 1024) continue;
      const info = inspectImageBuffer(buf);
      if (info) resolved.set(src, { buffer: buf, ...info });
    } catch {
      /* fall back to figure caption card */
    }
  }
  return resolved;
}

// ── Shared WinAnsi transliteration for PDF built-in fonts ───────────────────
const PDF_REPLACEMENTS = {
  '\u20b1': 'PHP ', // Philippine Peso
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u21d2': '=>',
  '\u21d0': '<=',
  '\u21d4': '<=>',
  '\u2265': '>=',
  '\u2264': '<=',
  '\u2260': '!=',
  '\u2248': '~',
  '\u221e': 'infinity',
  '\u2212': '-',
  '\u2011': '-',
  '\u2010': '-',
  '\u2012': '-',
  '\u2015': '--',
  '\u00a0': ' ',
  '\u200b': '',
  '\ufeff': '',
  '\u2713': 'v',
  '\u2714': 'v',
  '\u2717': 'x',
  '\u2718': 'x',
  '\u25cb': 'o',
  '\u25a1': '[ ]',
  '\u25a0': '*',
  '\u25b8': '>',
  '\u2208': ' in ',
  '\u2209': ' not in ',
  '\u2282': ' subset ',
  '\u222a': ' U ',
  '\u2229': ' intersect ',
  '\u2211': 'Sum',
  '\u221a': 'sqrt',
  '\u03c0': 'pi',
  '\u03b1': 'alpha',
  '\u03b2': 'beta',
  '\u03b3': 'gamma',
  '\u03b4': 'delta',
  '\u0394': 'Delta',
  '\u03b8': 'theta',
  '\u03bb': 'lambda',
  '\u03c3': 'sigma',
  '\u03a9': 'Omega',
  '\u2032': "'",
  '\u2033': '"',
  '\u2234': 'therefore',
  '\u2235': 'because',
};
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

function safePdf(value) {
  const text = String(value ?? '');
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0);
    if (ch === '\n' || ch === '\t' || (code >= 32 && code <= 126) || (code >= 161 && code <= 255) || WIN_ANSI_EXTRA.has(ch)) {
      out += ch;
    } else if (PDF_REPLACEMENTS[ch] !== undefined) {
      out += PDF_REPLACEMENTS[ch];
    } else {
      const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      out += base.length === 1 && base.charCodeAt(0) < 127 ? base : '';
    }
  }
  return out;
}

function pdfFontFor(run, family = 'serif') {
  if (run?.code) return 'Courier';
  if (family === 'sans') {
    if (run?.bold && run?.italic) return 'Helvetica-BoldOblique';
    if (run?.bold) return 'Helvetica-Bold';
    if (run?.italic) return 'Helvetica-Oblique';
    return 'Helvetica';
  }
  if (run?.bold && run?.italic) return 'Times-BoldItalic';
  if (run?.bold) return 'Times-Bold';
  if (run?.italic) return 'Times-Italic';
  return 'Times-Roman';
}

function computeTableWeights(rows, colCount) {
  const maxLen = new Array(colCount).fill(8);
  for (const row of rows) {
    let col = 0;
    for (const cell of row.cells) {
      if (col >= colCount) break;
      if (cell.colspan === 1) {
        const text = cellToPlain(cell);
        const longestLine = text.split('\n').reduce((m, line) => Math.max(m, line.length), 0);
        maxLen[col] = Math.max(maxLen[col], Math.min(64, longestLine));
      }
      col += cell.colspan;
    }
  }
  // Use square-root damping so narrow columns stay readable while wide ones get noticeably more room.
  const weights = maxLen.map((n) => Math.max(2.6, Math.sqrt(n)));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => w / total);
}

function answerSummaryFor(q) {
  const type = String(q.type ?? '').toUpperCase();
  if (type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_RESPONSE') {
    const picks = (q.choices ?? [])
      .map((c, i) => (c?.isCorrect ? `${String.fromCharCode(65 + i)}. ${plainText(c.text ?? '', 200)}` : null))
      .filter(Boolean);
    return picks.join('; ') || 'Not specified';
  }
  if (type === 'TRUE_FALSE') {
    const ans = q.answerKey?.answer ?? q.answer;
    return ans === true ? 'True' : ans === false ? 'False' : 'Not specified';
  }
  if (type === 'MODIFIED_TRUE_FALSE') {
    const ans = q.answerKey?.answer ?? q.answer;
    if (ans === true) return 'True';
    if (ans === false) {
      const corr = (q.answerKey?.correction ?? q.correction ?? []).map((c) => String(c ?? '').trim()).filter(Boolean);
      return corr.length ? `False — ${corr.join(' / ')}` : 'False';
    }
    return 'Not specified';
  }
  if (type === 'IDENTIFICATION' || type === 'SHORT_ANSWER') {
    const raw = q.answerKey?.accepted ?? q.accepted ?? [];
    const accepted = (Array.isArray(raw) ? raw : []).map((a) => String(a ?? '').trim()).filter(Boolean);
    return accepted.join(' / ') || 'Instructor-graded';
  }
  if (type === 'FILL_BLANKS') {
    const raw = q.answerKey?.blanks ?? q.blanks ?? [];
    const blanks = (Array.isArray(raw) ? raw : []).map((opts, i) => `(${i + 1}) ${(Array.isArray(opts) ? opts : [opts]).join(' / ')}`);
    return blanks.join('; ') || 'Instructor-graded';
  }
  if (type === 'MATCHING') {
    return (Array.isArray(q.pairs) ? q.pairs : []).map((p, i) => `${i + 1} -> ${String.fromCharCode(65 + i)} (${cleanStr(p.right, 100)})`).join('; ');
  }
  if (type === 'ORDERING') {
    return (Array.isArray(q.items) ? q.items : []).map((item, i) => `${i + 1}. ${cleanStr(item, 120)}`).join(' -> ');
  }
  if (type === 'ESSAY') return 'Open-ended (instructor-graded)';
  return '';
}

function collectPdf(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function buildMetaEntries(m) {
  const entries = [];
  if (m.courseSummary) entries.push({ label: 'Course', value: m.section ? `${m.courseSummary} · ${m.section}` : m.courseSummary });
  else if (m.topic) entries.push({ label: 'Topic', value: m.topic });
  if (m.term) entries.push({ label: 'Academic Term', value: m.term });
  if (m.instructor) entries.push({ label: 'Instructor', value: m.instructor });
  const scopeParts = [plural(m.chapters.length, 'chapter')];
  if (m.totalMinutes > 0) scopeParts.push(`~${formatDuration(m.totalMinutes)} study time`);
  if (m.activities.length > 0) scopeParts.push(plural(m.activities.length, 'activity', 'activities'));
  if (m.assessment.length > 0) scopeParts.push(plural(m.assessment.length, 'assessment item'));
  entries.push({ label: 'Module Scope', value: scopeParts.join(' · ') });
  const dateStr = formatDate(m.generatedAt);
  if (dateStr) entries.push({ label: 'Prepared', value: dateStr });
  if (m.source === 'AI' && m.model) entries.push({ label: 'Authoring Note', value: `AI-assisted (${m.model})` });
  return entries;
}

function buildTocEntries(m) {
  const rows = m.chapters.map((ch, i) => ({
    key: `ch:${i}`,
    badge: String(ch.number),
    title: ch.title,
    meta: [kindLabel(ch.kind), ch.estimatedMinutes ? `~${ch.estimatedMinutes} min` : '', ch.status === 'DRAFT' ? 'Draft' : ''].filter(Boolean).join(' · '),
  }));
  if (m.activities.length) rows.push({ key: 'activities', badge: 'A', title: 'Practice Activities', meta: plural(m.activities.length, 'activity', 'activities') });
  if (m.assessment.length) rows.push({ key: 'assessment', badge: 'Q', title: 'Assessment (Draft)', meta: plural(m.assessment.length, 'question') });
  if (m.resources.length) rows.push({ key: 'resources', badge: 'R', title: 'Module Resources', meta: plural(m.resources.length, 'resource') });
  if (m.references.length) rows.push({ key: 'references', badge: '§', title: 'References', meta: plural(m.references.length, 'source') });
  return rows;
}

// ── PDF renderer ────────────────────────────────────────────────────────────
/**
 * Build a textbook-styled PDF buffer for a learning module.
 * @param {object} rawModule
 * @param {{ loadImage?: (fileId: string) => Promise<Buffer|null> }} [options]
 * @returns {Promise<Buffer>}
 */
export async function buildModulePdf(rawModule, { loadImage } = {}) {
  const m = normalizeModuleDoc(rawModule);
  const parsedChapters = m.chapters.map((ch) => parseRichHtml(ch.contentHtml));
  const images = await resolveImages(parsedChapters, loadImage, m.chapters);

  const MARGIN_X = 52;
  const TOP_Y = 58;
  const PAGE_W = 595.28; // A4 portrait
  const PAGE_H = 841.89;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const BOTTOM_Y = PAGE_H - 54;

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: TOP_Y, bottom: 54, left: MARGIN_X, right: MARGIN_X },
    bufferPages: true,
    info: {
      Title: safePdf(m.title),
      Author: safePdf(m.instructor || 'Discenda'),
      Subject: safePdf(m.courseSummary || m.topic || 'Learning Module'),
      Creator: 'Discenda LMS',
    },
  });
  const done = collectPdf(doc);

  let y = TOP_Y;
  const sectionPages = new Map();
  const tocSlots = [];

  const currentPageIndex = () => doc.bufferedPageRange().count - 1;
  const newPage = () => {
    doc.addPage();
    y = TOP_Y;
    doc.x = MARGIN_X;
    doc.y = y;
  };
  const ensureSpace = (needed) => {
    if (y + needed > BOTTOM_Y && y > TOP_Y + 4) newPage();
  };

  const measureRuns = (runs, { width, size = 10.5, lineGap = 3.2, family = 'serif' }) => {
    const clean = (runs ?? []).map((r) => ({ ...r, text: safePdf(r.text) })).filter((r) => r.text.length > 0);
    if (!clean.length) return 0;
    const plain = clean.map((r) => r.text).join('');
    const hasBold = clean.some((r) => r.bold);
    doc.font(pdfFontFor({ bold: hasBold }, family)).fontSize(size);
    return Math.ceil(doc.heightOfString(plain, { width: Math.max(10, width - 1), lineGap })) + 1.5;
  };

  const drawRuns = (runs, { x = MARGIN_X, topY = y, width = CONTENT_W, size = 10.5, lineGap = 3.2, family = 'serif', color = PALETTE.ink, accentBold = false, align = 'left' }) => {
    const clean = (runs ?? []).map((r) => ({ ...r, text: safePdf(r.text) })).filter((r) => r.text.length > 0);
    if (!clean.length) return topY;
    let first = true;
    for (let i = 0; i < clean.length; i += 1) {
      const r = clean[i];
      const isLast = i === clean.length - 1;
      const runSize = r.code ? Math.max(8, size - 1.2) : (r.sup || r.sub) ? Math.max(7.5, size - 2.5) : size;
      const runColor = r.link ? PALETTE.brand : r.code ? PALETTE.brandDark : (accentBold && r.bold) ? PALETTE.brand : color;
      doc.font(pdfFontFor(r, family)).fontSize(runSize).fillColor(hex(runColor));
      const opts = {
        width,
        lineGap,
        align,
        continued: !isLast,
        underline: Boolean(r.underline || r.link),
        strike: Boolean(r.strike),
        ...(r.link && SAFE_LINK.test(r.link) ? { link: r.link } : {}),
      };
      if (first) {
        doc.text(r.text, x, topY, opts);
        first = false;
      } else {
        doc.text(r.text, opts);
      }
    }
    const endY = doc.y;
    doc.x = MARGIN_X;
    return endY;
  };

  const drawPill = (label, x, topY, { fg = PALETTE.brand, bg = PALETTE.brandSoft, borderColor = null, fontSize = 7.5 } = {}) => {
    const text = safePdf(label).toUpperCase();
    doc.font('Helvetica-Bold').fontSize(fontSize);
    const padX = 7;
    const h = fontSize + 7;
    const w = doc.widthOfString(text) + padX * 2;
    doc.save();
    doc.roundedRect(x, topY, w, h, 3.5).fill(hex(bg));
    if (borderColor) doc.roundedRect(x, topY, w, h, 3.5).lineWidth(0.6).strokeColor(hex(borderColor)).stroke();
    doc.fillColor(hex(fg)).text(text, x + padX, topY + 3.4, { lineBreak: false });
    doc.restore();
    return { width: w, height: h };
  };

  const measureBlock = (block, width) => {
    switch (block.type) {
      case 'heading': {
        const size = block.level === 2 ? 14 : block.level === 3 ? 11.8 : 10.6;
        return measureRuns(block.runs, { width, size, lineGap: 2.5, family: 'sans' }) + (block.level === 2 ? 14 : 8);
      }
      case 'p':
        return measureRuns(block.runs, { width, size: 10.5, lineGap: 3.4, family: 'serif' }) + 7;
      case 'li': {
        const indent = 16 + Math.min(3, block.depth ?? 0) * 14;
        return measureRuns(block.runs, { width: Math.max(40, width - indent), size: 10.3, lineGap: 3.1, family: 'serif' }) + 4;
      }
      case 'code': {
        const lines = safePdf(block.text).split('\n');
        doc.font('Courier').fontSize(8.4);
        const h = lines.reduce((sum, line) => sum + doc.heightOfString(line || ' ', { width: Math.max(40, width - 22), lineGap: 1.8 }), 0);
        return h + (block.language ? 20 : 0) + 18 + 8;
      }
      case 'rule':
        return 14;
      case 'callout': {
        const inner = (block.blocks ?? []).reduce((sum, b) => sum + measureBlock(b, Math.max(40, width - 26)), 0);
        return inner + 16 + 8;
      }
      default:
        return 24;
    }
  };

  const drawCodeBlock = (block, x, width) => {
    const codeText = safePdf(block.text);
    const lines = codeText.split('\n');
    const padX = 11;
    const padY = 8;
    const innerW = Math.max(40, width - padX * 2);
    doc.font('Courier').fontSize(8.3);
    const lineHeights = lines.map((line) => doc.heightOfString(line || ' ', { width: innerW, lineGap: 1.8 }));
    let start = 0;
    let firstSlice = true;

    while (start < lines.length) {
      const headerH = firstSlice && block.language ? 18 : 0;
      const minNeed = headerH + padY * 2 + lineHeights[start] + 2;
      if (y + minNeed > BOTTOM_Y) newPage();
      const avail = BOTTOM_Y - y - headerH - padY * 2;
      let end = start;
      let used = 0;
      while (end < lines.length && (end === start || used + lineHeights[end] <= avail)) {
        used += lineHeights[end];
        end += 1;
      }
      const boxH = headerH + padY * 2 + used;
      doc.save();
      doc.roundedRect(x, y, width, boxH, 5).fill(hex(PALETTE.codeBg));
      doc.roundedRect(x, y, width, boxH, 5).lineWidth(0.6).strokeColor(hex(PALETTE.codeBorder)).stroke();
      if (headerH > 0) {
        doc.save();
        doc.roundedRect(x, y, width, headerH, 5).clip();
        doc.rect(x, y, width, headerH).fill(hex(PALETTE.codeHeader));
        doc.restore();
        doc.rect(x, y + headerH - 4, width, 4).fill(hex(PALETTE.codeHeader));
        doc.font('Helvetica-Bold').fontSize(7.2).fillColor(hex(PALETTE.codeMuted))
          .text(safePdf(block.language).toUpperCase(), x + padX, y + 5.5, { lineBreak: false });
      }
      let cy = y + headerH + padY;
      doc.font('Courier').fontSize(8.3).fillColor(hex(PALETTE.codeText));
      for (let i = start; i < end; i += 1) {
        doc.text(lines[i] || ' ', x + padX, cy, { width: innerW, lineGap: 1.8 });
        cy += lineHeights[i];
      }
      doc.restore();
      y += boxH + 8;
      doc.x = MARGIN_X;
      start = end;
      firstSlice = false;
    }
  };

  const drawTable = (block, x, width) => {
    const rows = block.rows ?? [];
    if (!rows.length) return;
    const colCount = Math.max(1, Math.min(8, rows.reduce((mCols, r) => Math.max(mCols, r.cells.reduce((s, c) => s + c.colspan, 0)), 1)));
    const ratios = computeTableWeights(rows, colCount);
    const colWidths = ratios.map((r) => r * width);
    const fontSize = colCount >= 6 ? 8 : colCount >= 4 ? 8.6 : 9.2;
    const padX = 7;
    const padY = 5.5;
    const headerRow = rows[0]?.isHeader ? rows[0] : null;

    const measureRow = (row) => {
      let col = 0;
      let maxH = fontSize + padY * 2;
      for (const cell of row.cells) {
        if (col >= colCount) break;
        const span = Math.min(cell.colspan, colCount - col);
        const cw = colWidths.slice(col, col + span).reduce((a, b) => a + b, 0);
        const text = safePdf(cellToPlain(cell)) || ' ';
        doc.font(cell.isHeader || row.isHeader ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
        const h = doc.heightOfString(text, { width: Math.max(16, cw - padX * 2), lineGap: 1.8 }) + padY * 2;
        if (h > maxH) maxH = h;
        col += span;
      }
      return Math.ceil(maxH);
    };

    const drawRow = (row, zebra, isHeader) => {
      const rowH = measureRow(row);
      const maxPageH = BOTTOM_Y - TOP_Y;
      if (y + rowH > BOTTOM_Y && y > TOP_Y + 2 && rowH <= maxPageH) {
        newPage();
        if (!isHeader && headerRow) drawRow(headerRow, false, true);
      }
      const ry = y;
      doc.save();
      if (isHeader) doc.rect(x, ry, width, rowH).fill(hex(PALETTE.brandSoft));
      else if (zebra) doc.rect(x, ry, width, rowH).fill(hex(PALETTE.zebra));
      else doc.rect(x, ry, width, rowH).fill(hex(PALETTE.white));

      doc.lineWidth(0.5).strokeColor(hex(isHeader ? PALETTE.brandBorder : PALETTE.lineStrong));
      doc.rect(x, ry, width, rowH).stroke();

      let col = 0;
      let cx = x;
      for (const cell of row.cells) {
        if (col >= colCount) break;
        const span = Math.min(cell.colspan, colCount - col);
        const cw = colWidths.slice(col, col + span).reduce((a, b) => a + b, 0);
        if (col > 0) doc.moveTo(cx, ry).lineTo(cx, ry + rowH).stroke();
        const text = safePdf(cellToPlain(cell));
        if (text) {
          doc.font(cell.isHeader || isHeader ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(fontSize)
            .fillColor(hex(isHeader ? PALETTE.brandDark : PALETTE.ink))
            .text(text, cx + padX, ry + padY, { width: Math.max(16, cw - padX * 2), lineGap: 1.8 });
        }
        cx += cw;
        col += span;
      }
      doc.restore();
      y = ry + rowH;
      doc.x = MARGIN_X;
    };

    y += 3;
    rows.forEach((row, idx) => {
      const isHeader = Boolean(row.isHeader);
      drawRow(row, !isHeader && idx % 2 === 0, isHeader);
    });
    y += 9;
  };

  const drawFigureCard = (label, title, subtitle, x, width) => {
    const padX = 12;
    const padY = 9;
    doc.font('Helvetica-Bold').fontSize(9.2);
    const th = doc.heightOfString(safePdf(title), { width: width - padX * 2 });
    doc.font('Helvetica').fontSize(8.2);
    const sh = subtitle ? doc.heightOfString(safePdf(subtitle), { width: width - padX * 2 }) + 2 : 0;
    const h = padY * 2 + 12 + th + sh;
    ensureSpace(h + 4);
    doc.save();
    doc.roundedRect(x, y, width, h, 5).fill(hex(PALETTE.raised));
    doc.roundedRect(x, y, width, h, 5).lineWidth(0.7).strokeColor(hex(PALETTE.lineStrong)).stroke();
    doc.font('Helvetica-Bold').fontSize(7.2).fillColor(hex(PALETTE.brand)).text(safePdf(label).toUpperCase(), x + padX, y + padY, { lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(9.2).fillColor(hex(PALETTE.ink)).text(safePdf(title), x + padX, y + padY + 12, { width: width - padX * 2 });
    if (subtitle) {
      const linkOpt = SAFE_LINK.test(subtitle) ? { link: subtitle } : {};
      doc.font('Helvetica').fontSize(8.2).fillColor(hex(linkOpt.link ? PALETTE.brand : PALETTE.faint))
        .text(safePdf(subtitle), x + padX, y + padY + 12 + th + 2, { width: width - padX * 2, ...linkOpt });
    }
    doc.restore();
    y += h + 9;
    doc.x = MARGIN_X;
  };

  const renderBlock = (block, { x = MARGIN_X, width = CONTENT_W, inCallout = false } = {}) => {
    switch (block.type) {
      case 'heading': {
        const size = block.level === 2 ? 13.8 : block.level === 3 ? 11.6 : 10.5;
        const spaceBefore = inCallout ? 4 : block.level === 2 ? 15 : block.level === 3 ? 12 : 9;
        const spaceAfter = block.level === 2 ? 5 : 4;
        const boldRuns = block.runs.map((r) => ({ ...r, bold: true }));
        const h = measureRuns(boldRuns, { width, size, lineGap: 2.2, family: 'sans' });
        ensureSpace(spaceBefore + h + 46); // avoid orphan headings
        y += spaceBefore;
        if (block.level === 2 && !inCallout) {
          doc.save();
          doc.rect(x, y + 2, 3, Math.max(12, h - 3)).fill(hex(PALETTE.brand));
          doc.restore();
          y = drawRuns(boldRuns, { x: x + 9, topY: y, width: width - 9, size, lineGap: 2.2, family: 'sans', color: PALETTE.ink });
          doc.save();
          doc.moveTo(x, y + 2.5).lineTo(x + width, y + 2.5).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
          doc.restore();
          y += spaceAfter + 3;
        } else {
          const color = block.level === 3 ? PALETTE.brandDark : PALETTE.ink;
          y = drawRuns(boldRuns, { x, topY: y, width, size, lineGap: 2.2, family: 'sans', color });
          y += spaceAfter;
        }
        return;
      }
      case 'p': {
        const h = measureRuns(block.runs, { width, size: inCallout ? 10 : 10.5, lineGap: 3.3, family: 'serif' });
        if (!inCallout) ensureSpace(Math.min(h, 48));
        y = drawRuns(block.runs, {
          x,
          topY: y,
          width,
          size: inCallout ? 10 : 10.5,
          lineGap: 3.3,
          family: 'serif',
          color: inCallout ? PALETTE.soft : PALETTE.ink,
          accentBold: inCallout,
        });
        y += inCallout ? 4 : 6.5;
        return;
      }
      case 'li': {
        const depth = Math.min(3, block.depth ?? 0);
        const gutter = 15;
        const leftPad = depth * 14 + 4;
        const marker = block.ordered ? `${block.index}.` : depth === 0 ? '•' : depth === 1 ? '–' : '·';
        const textW = Math.max(40, width - leftPad - gutter);
        const h = measureRuns(block.runs, { width: textW, size: 10.3, lineGap: 3.1, family: 'serif' });
        if (!inCallout) ensureSpace(Math.min(h, 40));
        const itemY = y;
        doc.font(block.ordered ? 'Helvetica-Bold' : 'Helvetica').fontSize(block.ordered ? 9.4 : 10.5).fillColor(hex(PALETTE.brand))
          .text(safePdf(marker), x + leftPad, itemY + 0.5, { width: gutter - 2, align: 'right', lineBreak: false });
        y = drawRuns(block.runs, {
          x: x + leftPad + gutter + 3,
          topY: itemY,
          width: textW - 3,
          size: 10.3,
          lineGap: 3.1,
          family: 'serif',
          color: inCallout ? PALETTE.soft : PALETTE.ink,
          accentBold: inCallout,
        });
        y += 3.5;
        return;
      }
      case 'code':
        drawCodeBlock(block, x, width);
        return;
      case 'table':
        drawTable(block, x, width);
        return;
      case 'rule':
        ensureSpace(14);
        y += 6;
        doc.save();
        doc.moveTo(x, y).lineTo(x + width, y).lineWidth(0.6).strokeColor(hex(PALETTE.line)).stroke();
        doc.restore();
        y += 8;
        return;
      case 'callout': {
        const padX = 13;
        const padY = 9;
        const innerW = Math.max(40, width - padX * 2 - 4);
        const estInner = (block.blocks ?? []).reduce((sum, b) => sum + measureBlock(b, innerW), 0);
        const estH = estInner + padY * 2;
        if (estH <= BOTTOM_Y - TOP_Y) {
          ensureSpace(estH + 4);
          const startY = y;
          // Draw soft tint + border first using measured estimate; if runs wrap slightly shorter/taller,
          // re-stroke the exact left bar cleanly afterwards.
          doc.save();
          doc.roundedRect(x, startY, width, estH, 5).fill(hex(PALETTE.brandSoft));
          doc.roundedRect(x, startY, width, estH, 5).lineWidth(0.5).strokeColor(hex(PALETTE.brandBorder)).stroke();
          doc.rect(x, startY + 1, 3.2, estH - 2).fill(hex(PALETTE.brand));
          doc.restore();
          y = startY + padY;
          for (const inner of block.blocks) renderBlock(inner, { x: x + padX + 2, width: innerW, inCallout: true });
          y = Math.max(startY + estH, y + padY - 3) + 8;
        } else {
          // Very tall callout: stream across pages with a vertical accent stripe on each block.
          for (const inner of block.blocks) {
            const by = y;
            renderBlock(inner, { x: x + padX + 2, width: innerW, inCallout: true });
            doc.save();
            doc.rect(x, by, 3, Math.max(10, y - by - 2)).fill(hex(PALETTE.brand));
            doc.restore();
          }
          y += 6;
        }
        return;
      }
      case 'image': {
        const img = images.get(block.src);
        if (!img) {
          drawFigureCard('Figure', block.alt, SAFE_LINK.test(block.src) ? block.src : 'View in Discenda module', x, width);
          return;
        }
        const maxW = Math.min(width - 20, 440);
        const maxH = 260;
        const scale = Math.min(1, maxW / img.width, maxH / img.height);
        const drawW = Math.max(24, img.width * scale);
        const drawH = Math.max(24, img.height * scale);
        const boxH = drawH + 28;
        ensureSpace(boxH + 6);
        const boxY = y;
        doc.save();
        doc.roundedRect(x, boxY, width, boxH, 5).fill(hex(PALETTE.white));
        doc.roundedRect(x, boxY, width, boxH, 5).lineWidth(0.6).strokeColor(hex(PALETTE.line)).stroke();
        doc.image(img.buffer, x + (width - drawW) / 2, boxY + 8, { width: drawW, height: drawH });
        doc.font('Helvetica-Oblique').fontSize(8.2).fillColor(hex(PALETTE.faint))
          .text(safePdf(block.alt), x + 10, boxY + drawH + 13, { width: width - 20, align: 'center', lineBreak: false });
        doc.restore();
        y = boxY + boxH + 9;
        doc.x = MARGIN_X;
        return;
      }
      case 'embed':
        drawFigureCard('Video resource', block.title, block.src, x, width);
        return;
      default:
        break;
    }
  };

  const drawVisualGuide = (visual) => drawVisualGuidePdf(visual, {
    doc,
    PALETTE,
    hex,
    safePdf,
    MARGIN_X,
    CONTENT_W,
    getY: () => y,
    setY: (v) => { y = v; },
    ensureSpace,
    images,
  });

  const drawQuickCheck = (check) => {
    const padX = 14;
    const padY = 12;
    const innerW = CONTENT_W - padX * 2;
    doc.font('Helvetica-Bold').fontSize(10.2);
    const promptH = doc.heightOfString(safePdf(check.prompt), { width: innerW, lineGap: 2 });
    doc.font('Helvetica').fontSize(9.4);
    const optHeights = check.options.map((opt, i) => doc.heightOfString(safePdf(`${String.fromCharCode(65 + i)}.  ${opt}`), { width: innerW - 14, lineGap: 1.8 }) + 4);
    const optsH = optHeights.reduce((a, b) => a + b, 0);

    let ansH = 0;
    const answerLabel = `Answer Key: ${String.fromCharCode(65 + check.correctIndex)} — ${check.options[check.correctIndex] ?? ''}`;
    if (m.includeAnswers) {
      doc.font('Helvetica-Bold').fontSize(8.8);
      const lh = doc.heightOfString(safePdf(answerLabel), { width: innerW - 18, lineGap: 1.5 });
      doc.font('Helvetica').fontSize(8.5);
      const eh = check.explanation ? doc.heightOfString(safePdf(check.explanation), { width: innerW - 18, lineGap: 1.5 }) + 2 : 0;
      ansH = lh + eh + 14;
    }

    const totalH = padY * 2 + 16 + promptH + 8 + optsH + (ansH ? ansH + 8 : 0);
    ensureSpace(totalH + 6);
    const cardY = y;
    doc.save();
    doc.roundedRect(MARGIN_X, cardY, CONTENT_W, totalH, 6).fill(hex(PALETTE.brandTint));
    doc.roundedRect(MARGIN_X, cardY, CONTENT_W, totalH, 6).lineWidth(0.8).strokeColor(hex(PALETTE.brandBorder)).stroke();
    drawPill('Quick check · Self-assessment', MARGIN_X + padX, cardY + padY - 1, { fg: PALETTE.brandDark, bg: PALETTE.brandSoft, fontSize: 7 });
    let cy = cardY + padY + 18;
    doc.font('Helvetica-Bold').fontSize(10.2).fillColor(hex(PALETTE.ink)).text(safePdf(check.prompt), MARGIN_X + padX, cy, { width: innerW, lineGap: 2 });
    cy += promptH + 7;
    check.options.forEach((opt, i) => {
      const letter = String.fromCharCode(65 + i);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(hex(PALETTE.brand)).text(`${letter}.`, MARGIN_X + padX + 2, cy, { width: 14, lineBreak: false });
      doc.font('Helvetica').fontSize(9.4).fillColor(hex(PALETTE.ink)).text(safePdf(opt), MARGIN_X + padX + 18, cy, { width: innerW - 18, lineGap: 1.8 });
      cy += optHeights[i];
    });
    if (m.includeAnswers && ansH > 0) {
      cy += 4;
      doc.roundedRect(MARGIN_X + padX, cy, innerW, ansH, 4).fill(hex(PALETTE.okBg));
      doc.rect(MARGIN_X + padX, cy + 1, 2.8, ansH - 2).fill(hex(PALETTE.okFg));
      doc.font('Helvetica-Bold').fontSize(8.8).fillColor(hex(PALETTE.okFg)).text(safePdf(answerLabel), MARGIN_X + padX + 10, cy + 7, { width: innerW - 18, lineGap: 1.5 });
      if (check.explanation) {
        const lh = doc.heightOfString(safePdf(answerLabel), { width: innerW - 18, lineGap: 1.5 });
        doc.font('Helvetica').fontSize(8.5).fillColor(hex(PALETTE.ink)).text(safePdf(check.explanation), MARGIN_X + padX + 10, cy + 9 + lh, { width: innerW - 18, lineGap: 1.5 });
      }
    }
    doc.restore();
    y = cardY + totalH + 12;
    doc.x = MARGIN_X;
  };

  const drawResourceList = (heading, items) => {
    if (!items.length) return;
    ensureSpace(50);
    y += 4;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(hex(PALETTE.faint)).text(safePdf(heading).toUpperCase(), MARGIN_X, y, { characterSpacing: 0.6 });
    y += 14;
    for (const r of items) {
      const detail = r.url || r.fileName || '';
      doc.font('Helvetica-Bold').fontSize(9.4);
      const th = doc.heightOfString(safePdf(r.title), { width: CONTENT_W - 70 });
      const rowH = Math.max(24, th + (detail ? 18 : 10));
      ensureSpace(rowH + 4);
      doc.save();
      doc.roundedRect(MARGIN_X, y, CONTENT_W, rowH, 4).fill(hex(PALETTE.raised));
      doc.roundedRect(MARGIN_X, y, CONTENT_W, rowH, 4).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
      const pill = drawPill(r.type === 'FILE' ? 'File' : r.type === 'VIDEO' ? 'Video' : 'Link', MARGIN_X + 8, y + (rowH - 13) / 2, { fg: PALETTE.brandDark, bg: PALETTE.brandSoft, fontSize: 6.8 });
      const tx = MARGIN_X + 16 + pill.width;
      const tw = CONTENT_W - (tx - MARGIN_X) - 10;
      doc.font('Helvetica-Bold').fontSize(9.4).fillColor(hex(PALETTE.ink)).text(safePdf(r.title), tx, y + 5, { width: tw });
      if (detail) {
        doc.font('Helvetica').fontSize(8).fillColor(hex(r.url ? PALETTE.brand : PALETTE.faint))
          .text(safePdf(detail), tx, y + 6 + th, { width: tw, ...(r.url ? { link: r.url } : {}) });
      }
      doc.restore();
      y += rowH + 5;
    }
    y += 4;
  };

  // ── PAGE 1: COVER PAGE ────────────────────────────────────────────────────
  // Top brand accent bar
  doc.save();
  doc.rect(0, 0, PAGE_W, 8).fill(hex(PALETTE.brand));
  doc.rect(0, 8, PAGE_W, 3).fill(hex(PALETTE.brandSoft));
  doc.restore();

  y = 42;
  if (m.institution) {
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(hex(PALETTE.faint))
      .text(safePdf(m.institution).toUpperCase(), MARGIN_X, y, { width: CONTENT_W, characterSpacing: 1.1 });
    y = doc.y + 10;
  }

  // Category & status pills
  const badge = STATUS_BADGES[m.status];
  let px = MARGIN_X;
  const cat = drawPill('Learning module', px, y, { fg: PALETTE.brandDark, bg: PALETTE.brandSoft, borderColor: PALETTE.brandBorder, fontSize: 7.8 });
  px += cat.width + 6;
  if (badge) {
    const sb = drawPill(badge.label, px, y, { fg: badge.fg, bg: badge.bg, borderColor: badge.border, fontSize: 7.8 });
    px += sb.width + 6;
  }
  if (m.source === 'AI' && !m.status.startsWith('AI_')) {
    drawPill('AI-assisted', px, y, { fg: PALETTE.brand, bg: PALETTE.brandTint, borderColor: PALETTE.brandBorder, fontSize: 7.8 });
  }
  y += cat.height + 16;

  // Title
  doc.font('Helvetica-Bold').fontSize(26).fillColor(hex(PALETTE.ink)).text(safePdf(m.title), MARGIN_X, y, { width: CONTENT_W, lineGap: 2 });
  y = doc.y + 10;
  doc.save();
  doc.roundedRect(MARGIN_X, y, 64, 3.5, 1.75).fill(hex(PALETTE.brand));
  doc.restore();
  y += 18;

  // Overview
  if (m.overview) {
    doc.font('Times-Roman').fontSize(11.4).fillColor(hex(PALETTE.soft)).text(safePdf(m.overview), MARGIN_X, y, { width: CONTENT_W, lineGap: 4 });
    y = doc.y + 16;
  }

  // Metadata card (2 columns)
  const metaEntries = buildMetaEntries(m);
  if (metaEntries.length) {
    const padX = 14;
    const padY = 11;
    const colGap = 16;
    const colW = (CONTENT_W - padX * 2 - colGap) / 2;
    const metaRows = [];
    for (let i = 0; i < metaEntries.length; i += 2) metaRows.push(metaEntries.slice(i, i + 2));
    const rowHs = metaRows.map((pair) => pair.reduce((mx, item) => {
      doc.font('Helvetica-Bold').fontSize(9.5);
      return Math.max(mx, 11 + doc.heightOfString(safePdf(item.value), { width: colW, lineGap: 1.5 }));
    }, 24));
    const cardH = padY * 2 + rowHs.reduce((a, b) => a + b, 0) + (metaRows.length - 1) * 9;
    ensureSpace(cardH + 6);
    const cy0 = y;
    doc.save();
    doc.roundedRect(MARGIN_X, cy0, CONTENT_W, cardH, 6).fill(hex(PALETTE.raised));
    doc.roundedRect(MARGIN_X, cy0, CONTENT_W, cardH, 6).lineWidth(0.7).strokeColor(hex(PALETTE.line)).stroke();
    let ry = cy0 + padY;
    metaRows.forEach((pair, rIdx) => {
      pair.forEach((item, cIdx) => {
        const cx = MARGIN_X + padX + cIdx * (colW + colGap);
        doc.font('Helvetica-Bold').fontSize(7.2).fillColor(hex(PALETTE.faint)).text(safePdf(item.label).toUpperCase(), cx, ry, { width: colW, characterSpacing: 0.6, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(hex(PALETTE.ink)).text(safePdf(item.value), cx, ry + 11, { width: colW, lineGap: 1.5 });
      });
      ry += rowHs[rIdx] + 9;
    });
    doc.restore();
    y = cy0 + cardH + 16;
  }

  // Learning objectives card
  if (m.objectives.length) {
    const padX = 15;
    const padY = 12;
    const innerW = CONTENT_W - padX * 2 - 4;
    doc.font('Times-Roman').fontSize(10.2);
    const itemHs = m.objectives.map((o) => doc.heightOfString(safePdf(o), { width: innerW - 20, lineGap: 2.2 }) + 4);
    const cardH = padY * 2 + 28 + itemHs.reduce((a, b) => a + b, 0);
    if (cardH <= BOTTOM_Y - TOP_Y) {
      ensureSpace(cardH + 6);
      const cy0 = y;
      doc.save();
      doc.roundedRect(MARGIN_X, cy0, CONTENT_W, cardH, 6).fill(hex(PALETTE.brandTint));
      doc.roundedRect(MARGIN_X, cy0, CONTENT_W, cardH, 6).lineWidth(0.7).strokeColor(hex(PALETTE.brandBorder)).stroke();
      doc.rect(MARGIN_X, cy0 + 1, 3.5, cardH - 2).fill(hex(PALETTE.brand));
      doc.font('Helvetica-Bold').fontSize(8).fillColor(hex(PALETTE.brandDark)).text('LEARNING OBJECTIVES', MARGIN_X + padX + 2, cy0 + padY, { characterSpacing: 0.8, lineBreak: false });
      doc.font('Helvetica').fontSize(8.6).fillColor(hex(PALETTE.soft)).text('By the end of this module, you should be able to:', MARGIN_X + padX + 2, cy0 + padY + 12, { lineBreak: false });
      let iy = cy0 + padY + 27;
      m.objectives.forEach((obj, i) => {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(hex(PALETTE.brand)).text(`${i + 1}.`, MARGIN_X + padX + 2, iy + 0.5, { width: 15, align: 'right', lineBreak: false });
        doc.font('Times-Roman').fontSize(10.2).fillColor(hex(PALETTE.ink)).text(safePdf(obj), MARGIN_X + padX + 21, iy, { width: innerW - 20, lineGap: 2.2 });
        iy += itemHs[i];
      });
      doc.restore();
      y = cy0 + cardH + 16;
    } else {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(hex(PALETTE.brandDark)).text('LEARNING OBJECTIVES', MARGIN_X, y, { characterSpacing: 0.8 });
      y += 14;
      m.objectives.forEach((obj, i) => {
        renderBlock({ type: 'li', ordered: true, index: i + 1, depth: 0, runs: [{ text: obj }] });
      });
      y += 10;
    }
  }

  // Table of contents
  const tocRows = buildTocEntries(m);
  if (tocRows.length) {
    ensureSpace(58);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(hex(PALETTE.faint)).text('CONTENTS OF THIS MODULE', MARGIN_X, y, { characterSpacing: 0.8 });
    y += 13;
    for (let i = 0; i < tocRows.length; i += 1) {
      const row = tocRows[i];
      doc.font('Helvetica-Bold').fontSize(9.8);
      const th = doc.heightOfString(safePdf(row.title), { width: CONTENT_W - 108 });
      const rowH = Math.max(28, th + (row.meta ? 15 : 10));
      ensureSpace(rowH + 4);
      const ry = y;
      doc.save();
      if (i % 2 === 0) doc.rect(MARGIN_X, ry, CONTENT_W, rowH).fill(hex(PALETTE.zebra));
      doc.moveTo(MARGIN_X, ry + rowH).lineTo(MARGIN_X + CONTENT_W, ry + rowH).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
      if (i === 0) doc.moveTo(MARGIN_X, ry).lineTo(MARGIN_X + CONTENT_W, ry).lineWidth(0.6).strokeColor(hex(PALETTE.lineStrong)).stroke();
      doc.roundedRect(MARGIN_X + 6, ry + (rowH - 18) / 2, 20, 18, 4).fill(hex(PALETTE.brandSoft));
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(hex(PALETTE.brand)).text(safePdf(row.badge), MARGIN_X + 6, ry + (rowH - 18) / 2 + 4.5, { width: 20, align: 'center', lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9.8).fillColor(hex(PALETTE.ink)).text(safePdf(row.title), MARGIN_X + 34, ry + 5.5, { width: CONTENT_W - 108 });
      if (row.meta) {
        doc.font('Helvetica').fontSize(8).fillColor(hex(PALETTE.faint)).text(safePdf(row.meta), MARGIN_X + 34, ry + 6.5 + th, { width: CONTENT_W - 108, lineBreak: false });
      }
      tocSlots.push({ key: row.key, pageIdx: currentPageIndex(), x: MARGIN_X + CONTENT_W - 58, y: ry + (rowH - 9) / 2, width: 52 });
      doc.restore();
      y += rowH;
    }
    y += 14;
  } else {
    ensureSpace(34);
    doc.font('Helvetica-Oblique').fontSize(9.5).fillColor(hex(PALETTE.faint)).text('No chapters have been added to this module yet.', MARGIN_X, y);
    y += 22;
  }

  // Cover notice banner
  if (m.notice) {
    doc.font('Helvetica').fontSize(8.6);
    const nh = doc.heightOfString(safePdf(m.notice), { width: CONTENT_W - 28, lineGap: 1.6 }) + 16;
    ensureSpace(nh + 4);
    const ny = Math.max(y + 4, BOTTOM_Y - nh);
    doc.save();
    doc.roundedRect(MARGIN_X, ny, CONTENT_W, nh, 5).fill(hex(PALETTE.warnBg));
    doc.roundedRect(MARGIN_X, ny, CONTENT_W, nh, 5).lineWidth(0.6).strokeColor(hex(PALETTE.warnBorder)).stroke();
    doc.rect(MARGIN_X, ny + 1, 3, nh - 2).fill(hex(PALETTE.warnFg));
    doc.font('Helvetica').fontSize(8.6).fillColor(hex(PALETTE.warnFg)).text(safePdf(m.notice), MARGIN_X + 14, ny + 8, { width: CONTENT_W - 24, lineGap: 1.6 });
    doc.restore();
    y = ny + nh;
  }

  const drawSectionBanner = (eyebrow, title, { subtitle, pills = [], objectives = [] } = {}) => {
    let bx = MARGIN_X;
    doc.font('Helvetica-Bold').fontSize(8.2).fillColor(hex(PALETTE.brand)).text(safePdf(eyebrow).toUpperCase(), bx, y + 3, { characterSpacing: 0.9, lineBreak: false });
    bx += doc.widthOfString(safePdf(eyebrow).toUpperCase(), { characterSpacing: 0.9 }) + 10;
    for (const p of pills) {
      const drawn = drawPill(p.label, bx, y, p);
      bx += drawn.width + 6;
    }
    if (subtitle) {
      doc.font('Helvetica').fontSize(8.5).fillColor(hex(PALETTE.faint)).text(safePdf(subtitle), bx + 2, y + 3, { lineBreak: false });
    }
    y += 21;
    doc.font('Helvetica-Bold').fontSize(19.5).fillColor(hex(PALETTE.ink)).text(safePdf(title), MARGIN_X, y, { width: CONTENT_W, lineGap: 1.5 });
    y = doc.y + 8;
    doc.save();
    doc.rect(MARGIN_X, y, 48, 2.2).fill(hex(PALETTE.brand));
    doc.moveTo(MARGIN_X + 52, y + 1.1).lineTo(MARGIN_X + CONTENT_W, y + 1.1).lineWidth(0.6).strokeColor(hex(PALETTE.lineStrong)).stroke();
    doc.restore();
    y += 13;

    if (objectives.length) {
      const padX = 12;
      const padY = 8;
      doc.font('Helvetica').fontSize(9.1);
      const hs = objectives.map((o) => doc.heightOfString(safePdf(o), { width: CONTENT_W - padX * 2 - 16, lineGap: 1.6 }) + 3);
      const oh = padY * 2 + 13 + hs.reduce((a, b) => a + b, 0);
      ensureSpace(oh + 4);
      const oy = y;
      doc.save();
      doc.roundedRect(MARGIN_X, oy, CONTENT_W, oh, 5).fill(hex(PALETTE.raised));
      doc.roundedRect(MARGIN_X, oy, CONTENT_W, oh, 5).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
      doc.font('Helvetica-Bold').fontSize(7.4).fillColor(hex(PALETTE.brandDark)).text('CHAPTER OBJECTIVES', MARGIN_X + padX, oy + padY, { characterSpacing: 0.6, lineBreak: false });
      let iy = oy + padY + 13;
      objectives.forEach((o, i) => {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(hex(PALETTE.brand)).text('•', MARGIN_X + padX + 2, iy - 0.5, { lineBreak: false });
        doc.font('Helvetica').fontSize(9.1).fillColor(hex(PALETTE.soft)).text(safePdf(o), MARGIN_X + padX + 14, iy, { width: CONTENT_W - padX * 2 - 16, lineGap: 1.6 });
        iy += hs[i];
      });
      doc.restore();
      y = oy + oh + 12;
    }
  };

  // ── CHAPTERS ──────────────────────────────────────────────────────────────
  m.chapters.forEach((ch, idx) => {
    newPage();
    sectionPages.set(`ch:${idx}`, doc.bufferedPageRange().count);
    const pills = [{ label: kindLabel(ch.kind), fg: PALETTE.brandDark, bg: PALETTE.brandSoft, fontSize: 7.2 }];
    if (ch.status === 'DRAFT') pills.push({ label: 'Draft', fg: PALETTE.warnFg, bg: PALETTE.warnBg, borderColor: PALETTE.warnBorder, fontSize: 7.2 });
    drawSectionBanner(`Chapter ${ch.number} of ${m.chapters.length}`, ch.title, {
      pills,
      subtitle: ch.estimatedMinutes ? `~${ch.estimatedMinutes} min read` : '',
      objectives: ch.objectives,
    });
    const blocks = parsedChapters[idx];
    if (blocks.length === 0 && !ch.visual && !ch.selfCheck && !ch.resources.length) {
      doc.font('Helvetica-Oblique').fontSize(9.8).fillColor(hex(PALETTE.faint)).text('This chapter has no written content yet.', MARGIN_X, y);
      y += 18;
    } else {
      for (const block of blocks) renderBlock(block);
    }
    if (ch.visual) drawVisualGuide(ch.visual);
    if (ch.selfCheck) drawQuickCheck(ch.selfCheck);
    if (ch.resources.length) drawResourceList('Chapter attachments', ch.resources);
  });

  // ── PRACTICE ACTIVITIES ───────────────────────────────────────────────────
  if (m.activities.length) {
    newPage();
    sectionPages.set('activities', doc.bufferedPageRange().count);
    drawSectionBanner('Applied learning', 'Practice Activities', { pills: [{ label: plural(m.activities.length, 'activity', 'activities'), fg: PALETTE.brandDark, bg: PALETTE.brandSoft, fontSize: 7.2 }] });
    m.activities.forEach((act, idx) => {
      const padX = 14;
      const padY = 11;
      const innerW = CONTENT_W - padX * 2;
      doc.font('Helvetica-Bold').fontSize(11);
      const th = doc.heightOfString(safePdf(act.title), { width: innerW });
      doc.font('Times-Roman').fontSize(10.3);
      const ih = act.instructions ? doc.heightOfString(safePdf(act.instructions), { width: innerW, lineGap: 3 }) + 6 : 0;
      const boxH = padY * 2 + 13 + th + ih;
      if (boxH <= BOTTOM_Y - TOP_Y) {
        ensureSpace(boxH + 6);
        const ay = y;
        doc.save();
        doc.roundedRect(MARGIN_X, ay, CONTENT_W, boxH, 5).fill(hex(PALETTE.white));
        doc.roundedRect(MARGIN_X, ay, CONTENT_W, boxH, 5).lineWidth(0.7).strokeColor(hex(PALETTE.lineStrong)).stroke();
        doc.rect(MARGIN_X, ay + 1, 3, boxH - 2).fill(hex(PALETTE.brand));
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(hex(PALETTE.brand)).text(`ACTIVITY ${idx + 1}`, MARGIN_X + padX + 2, ay + padY, { characterSpacing: 0.7, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(11).fillColor(hex(PALETTE.ink)).text(safePdf(act.title), MARGIN_X + padX + 2, ay + padY + 13, { width: innerW - 2 });
        if (act.instructions) {
          doc.font('Times-Roman').fontSize(10.3).fillColor(hex(PALETTE.ink)).text(safePdf(act.instructions), MARGIN_X + padX + 2, ay + padY + 18 + th, { width: innerW - 2, lineGap: 3 });
        }
        doc.restore();
        y = ay + boxH + 10;
      } else {
        renderBlock({ type: 'heading', level: 3, runs: [{ text: `Activity ${idx + 1}: ${act.title}` }] });
        if (act.instructions) renderBlock({ type: 'p', runs: [{ text: act.instructions }] });
      }
    });
  }

  // ── ASSESSMENT (DRAFT) ────────────────────────────────────────────────────
  if (m.assessment.length) {
    newPage();
    sectionPages.set('assessment', doc.bufferedPageRange().count);
    drawSectionBanner('Check for mastery', 'Assessment (Draft)', {
      pills: [{ label: plural(m.assessment.length, 'question'), fg: PALETTE.brandDark, bg: PALETTE.brandSoft, fontSize: 7.2 }],
      subtitle: m.status.startsWith('AI_') ? 'Review and edit before administering' : '',
    });
    m.assessment.forEach((q, idx) => {
      const type = String(q.type ?? '').toUpperCase();
      const typeLabel = QUESTION_TYPE_LABELS[type] ?? type;
      const pts = Number.isFinite(Number(q.points)) ? `${Number(q.points)} pt${Number(q.points) === 1 ? '' : 's'}` : '';
      const stem = plainText(q.text ?? '', 2000);
      ensureSpace(64);
      const qy = y;
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(hex(PALETTE.brand)).text(`${idx + 1}.`, MARGIN_X, qy, { width: 20, lineBreak: false });
      const pill = drawPill(typeLabel, MARGIN_X + 22, qy - 1.5, { fg: PALETTE.faint, bg: PALETTE.raised, borderColor: PALETTE.line, fontSize: 6.8 });
      if (pts) doc.font('Helvetica').fontSize(8).fillColor(hex(PALETTE.faint)).text(pts, MARGIN_X + 28 + pill.width, qy + 1, { lineBreak: false });
      y = qy + 16;
      doc.font('Times-Roman').fontSize(10.5).fillColor(hex(PALETTE.ink)).text(safePdf(stem), MARGIN_X + 22, y, { width: CONTENT_W - 22, lineGap: 2.8 });
      y = doc.y + 4;
      if (type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_RESPONSE') {
        for (const [ci, choice] of (q.choices ?? []).entries()) {
          ensureSpace(16);
          const cy = y;
          doc.font('Helvetica-Bold').fontSize(9).fillColor(hex(PALETTE.soft)).text(`${String.fromCharCode(65 + ci)}.`, MARGIN_X + 26, cy, { width: 15, lineBreak: false });
          doc.font('Times-Roman').fontSize(10).fillColor(hex(PALETTE.ink)).text(safePdf(plainText(choice?.text ?? '', 500)), MARGIN_X + 42, cy, { width: CONTENT_W - 44, lineGap: 2 });
          y = doc.y + 2;
        }
      } else if (type === 'TRUE_FALSE') {
        doc.font('Helvetica').fontSize(9.2).fillColor(hex(PALETTE.soft)).text('A. True     B. False', MARGIN_X + 26, y);
        y = doc.y + 3;
      } else if (type === 'MATCHING' && Array.isArray(q.pairs)) {
        for (const [pi, pair] of q.pairs.entries()) {
          ensureSpace(16);
          const half = (CONTENT_W - 40) / 2;
          const py = y;
          doc.font('Times-Roman').fontSize(9.8).fillColor(hex(PALETTE.ink)).text(safePdf(`${pi + 1}. ${pair.left ?? ''}`), MARGIN_X + 26, py, { width: half - 8 });
          const leftEnd = doc.y;
          doc.font('Times-Roman').fontSize(9.8).fillColor(hex(PALETTE.ink)).text(safePdf(`${String.fromCharCode(65 + pi)}. ${pair.right ?? ''}`), MARGIN_X + 26 + half, py, { width: half });
          y = Math.max(leftEnd, doc.y) + 2;
        }
      } else if (type === 'ORDERING' && Array.isArray(q.items)) {
        for (const [oi, item] of q.items.entries()) {
          ensureSpace(16);
          doc.font('Times-Roman').fontSize(9.8).fillColor(hex(PALETTE.ink)).text(safePdf(`[   ]  ${String.fromCharCode(65 + oi)}. ${item}`), MARGIN_X + 26, y, { width: CONTENT_W - 30 });
          y = doc.y + 2;
        }
      } else if (type === 'ESSAY' || type === 'SHORT_ANSWER' || type === 'IDENTIFICATION') {
        const lineCount = type === 'ESSAY' ? 4 : type === 'SHORT_ANSWER' ? 2 : 1;
        for (let l = 0; l < lineCount; l += 1) {
          ensureSpace(18);
          y += 14;
          doc.save();
          doc.moveTo(MARGIN_X + 26, y).lineTo(MARGIN_X + CONTENT_W - 6, y).lineWidth(0.5).strokeColor(hex(PALETTE.lineStrong)).stroke();
          doc.restore();
        }
        y += 3;
      }
      y += 8;
    });

    if (m.includeAnswers) {
      ensureSpace(64);
      y += 6;
      drawPill('Instructor answer key', MARGIN_X, y, { fg: PALETTE.okFg, bg: PALETTE.okBg, borderColor: PALETTE.okBorder, fontSize: 7.5 });
      y += 20;
      m.assessment.forEach((q, idx) => {
        const ans = answerSummaryFor(q);
        const exp = cleanStr(q.explanation, 500);
        ensureSpace(22);
        const ay = y;
        doc.font('Helvetica-Bold').fontSize(8.8).fillColor(hex(PALETTE.okFg)).text(`${idx + 1}.`, MARGIN_X, ay, { width: 18, lineBreak: false });
        const runs = [{ text: ans, bold: true }];
        if (exp) runs.push({ text: ` — ${exp}`, italic: true });
        y = drawRuns(runs, { x: MARGIN_X + 20, topY: ay, width: CONTENT_W - 22, size: 8.8, lineGap: 2, family: 'sans', color: PALETTE.soft }) + 3;
      });
    }
  }

  // ── MODULE RESOURCES & REFERENCES ─────────────────────────────────────────
  if (m.resources.length) {
    newPage();
    sectionPages.set('resources', doc.bufferedPageRange().count);
    drawSectionBanner('Supporting materials', 'Module Resources');
    drawResourceList('Files and links', m.resources);
  }
  if (m.references.length) {
    if (!m.resources.length) newPage();
    else { ensureSpace(90); y += 12; }
    sectionPages.set('references', doc.bufferedPageRange().count);
    drawSectionBanner('Sources', 'References');
    m.references.forEach((ref, idx) => {
      renderBlock({ type: 'li', ordered: true, index: idx + 1, depth: 0, runs: [{ text: ref }] });
    });
  }

  // Stamp exact page numbers onto cover TOC rows
  for (const slot of tocSlots) {
    const num = sectionPages.get(slot.key);
    if (!num) continue;
    doc.switchToPage(slot.pageIdx);
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica-Bold').fontSize(8.8).fillColor(hex(PALETTE.faint))
      .text(`p. ${num}`, slot.x, slot.y, { width: slot.width, align: 'right', lineBreak: false });
    doc.page.margins.bottom = savedBottom;
  }

  // Running headers (pages 2..N) and footers (all pages)
  const range = doc.bufferedPageRange();
  const headerLeft = safePdf(m.courseCode || (m.institution ? m.institution : 'Learning Module'));
  const headerRight = safePdf(m.title.length > 62 ? `${m.title.slice(0, 61).trimEnd()}…` : m.title);
  const footerLeft = safePdf(m.footer);
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    const savedTop = doc.page.margins.top;
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.top = 0;
    doc.page.margins.bottom = 0;
    if (i > 0) {
      doc.save();
      doc.rect(0, 0, PAGE_W, 3).fill(hex(PALETTE.brand));
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(hex(PALETTE.brand)).text(headerLeft.toUpperCase(), MARGIN_X, 24, { width: CONTENT_W * 0.45, lineBreak: false, characterSpacing: 0.4 });
      doc.font('Helvetica').fontSize(7.8).fillColor(hex(PALETTE.faint)).text(headerRight, MARGIN_X + CONTENT_W * 0.42, 24, { width: CONTENT_W * 0.58, align: 'right', lineBreak: false });
      doc.moveTo(MARGIN_X, 37).lineTo(MARGIN_X + CONTENT_W, 37).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
      doc.restore();
    }
    doc.save();
    const fy = PAGE_H - 34;
    doc.moveTo(MARGIN_X, fy - 7).lineTo(MARGIN_X + CONTENT_W, fy - 7).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
    doc.font('Helvetica').fontSize(7.8).fillColor(hex(PALETTE.faint)).text(footerLeft, MARGIN_X, fy, { width: CONTENT_W * 0.72, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(7.8).fillColor(hex(PALETTE.faint)).text(`Page ${i + 1} of ${range.count}`, MARGIN_X + CONTENT_W * 0.72, fy, { width: CONTENT_W * 0.28, align: 'right', lineBreak: false });
    doc.restore();
    doc.page.margins.top = savedTop;
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();
  return done;
}

// ── Word (.docx) renderer ───────────────────────────────────────────────────
/**
 * Build a textbook-styled Word (.docx) buffer for a learning module.
 * @param {object} rawModule
 * @param {{ loadImage?: (fileId: string) => Promise<Buffer|null> }} [options]
 * @returns {Promise<Buffer>}
 */
export async function buildModuleDocx(rawModule, { loadImage } = {}) {
  const m = normalizeModuleDoc(rawModule);
  const parsedChapters = m.chapters.map((ch) => parseRichHtml(ch.contentHtml));
  const images = await resolveImages(parsedChapters, loadImage, m.chapters);

  const PAGE_W = 11906; // A4 width in twips
  const PAGE_H = 16838; // A4 height in twips
  const MARGIN_X = 1008; // 0.7 in
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 9890 twips

  const toDocxRuns = (runs, { font = 'Georgia', size = 21, color = PALETTE.ink, bold = false, accentBold = false } = {}) => {
    const out = [];
    for (const r of runs ?? []) {
      const parts = String(r.text ?? '').split('\n');
      parts.forEach((part, pIdx) => {
        const isBold = bold || Boolean(r.bold);
        const runProps = {
          text: part,
          font: r.code ? 'Consolas' : font,
          size: r.code ? Math.max(16, size - 2) : size,
          bold: isBold,
          italics: Boolean(r.italic),
          underline: r.underline || r.link ? { type: 'single' } : undefined,
          strike: Boolean(r.strike),
          subScript: Boolean(r.sub),
          superScript: Boolean(r.sup),
          color: r.link ? PALETTE.brand : r.code ? PALETTE.brandDark : (accentBold && isBold) ? PALETTE.brand : color,
          shading: r.code ? shade(PALETTE.inlineCodeBg) : undefined,
          highlight: r.mark ? 'yellow' : undefined,
          break: pIdx > 0 ? 1 : undefined,
        };
        if (r.link && SAFE_LINK.test(r.link) && part) {
          out.push(new ExternalHyperlink({ link: r.link, children: [new TextRun(runProps)] }));
        } else if (part || pIdx > 0) {
          out.push(new TextRun(runProps));
        }
      });
    }
    return out;
  };

  const pillRun = (label, { fg = PALETTE.brandDark, bg = PALETTE.brandSoft, size = 15 } = {}) =>
    new TextRun({ text: `  ${String(label).toUpperCase()}  `, font: 'Calibri', size, bold: true, color: fg, shading: shade(bg) });

  const renderCard = (bodyChildren, { fill = PALETTE.raised, borderColor = PALETTE.lineStrong, leftColor = null, leftSize = 24, width = CONTENT_W, pad = 160, cantSplit = false, spaceAfter = 180 } = {}) => {
    const borders = allBorders(borderColor, 6);
    if (leftColor) borders.left = border(leftColor, leftSize);
    const tbl = new Table({
      width: { size: width, type: WidthType.DXA },
      columnWidths: [width],
      layout: TableLayoutType.FIXED,
      borders,
      rows: [
        new TableRow({
          cantSplit,
          children: [
            new TableCell({
              width: { size: width, type: WidthType.DXA },
              shading: shade(fill),
              margins: { top: pad, bottom: pad, left: pad + 40, right: pad + 40 },
              borders,
              children: bodyChildren.length ? bodyChildren : [new Paragraph({ text: '' })],
            }),
          ],
        }),
      ],
    });
    return spaceAfter > 0
      ? [tbl, new Paragraph({ text: '', spacing: { before: 0, after: spaceAfter, line: 40 } })]
      : [tbl];
  };

  const renderDocxTable = (block, width = CONTENT_W) => {
    const rows = block.rows ?? [];
    if (!rows.length) return [];
    const colCount = Math.max(1, Math.min(8, rows.reduce((mx, r) => Math.max(mx, r.cells.reduce((s, c) => s + c.colspan, 0)), 1)));
    const ratios = computeTableWeights(rows, colCount);
    const colWidths = ratios.map((r) => Math.max(600, Math.round(r * width)));
    // Adjust final column so sum matches width exactly
    const diff = width - colWidths.reduce((a, b) => a + b, 0);
    colWidths[colWidths.length - 1] += diff;
    const fontSize = colCount >= 6 ? 16 : colCount >= 4 ? 17 : 19;

    const tblRows = rows.map((row, rIdx) => {
      const isHeader = Boolean(row.isHeader);
      const zebra = !isHeader && rIdx % 2 === 0;
      let col = 0;
      const cells = [];
      for (const cell of row.cells) {
        if (col >= colCount) break;
        const span = Math.min(cell.colspan, colCount - col);
        const cw = colWidths.slice(col, col + span).reduce((a, b) => a + b, 0);
        const text = cellToPlain(cell);
        const paras = (text ? text.split('\n') : ['']).map((line) =>
          new Paragraph({
            spacing: { before: 0, after: 40, line: 260 },
            children: [new TextRun({ text: line, font: 'Calibri', size: fontSize, bold: isHeader || Boolean(cell.isHeader), color: isHeader ? PALETTE.brandDark : PALETTE.ink })],
          }),
        );
        cells.push(new TableCell({
          width: { size: cw, type: WidthType.DXA },
          columnSpan: span > 1 ? span : undefined,
          verticalAlign: VerticalAlign.CENTER,
          shading: shade(isHeader ? PALETTE.brandSoft : zebra ? PALETTE.zebra : PALETTE.white),
          margins: { top: 90, bottom: 90, left: 120, right: 120 },
          borders: allBorders(isHeader ? PALETTE.brandBorder : PALETTE.lineStrong, 4),
          children: paras,
        }));
        col += span;
      }
      while (col < colCount) {
        cells.push(new TableCell({
          width: { size: colWidths[col], type: WidthType.DXA },
          shading: shade(isHeader ? PALETTE.brandSoft : zebra ? PALETTE.zebra : PALETTE.white),
          borders: allBorders(isHeader ? PALETTE.brandBorder : PALETTE.lineStrong, 4),
          children: [new Paragraph({ text: '' })],
        }));
        col += 1;
      }
      return new TableRow({ tableHeader: isHeader, cantSplit: true, children: cells });
    });

    return [
      new Table({
        width: { size: width, type: WidthType.DXA },
        columnWidths: colWidths,
        layout: TableLayoutType.FIXED,
        rows: tblRows,
      }),
      new Paragraph({ text: '', spacing: { before: 0, after: 140, line: 40 } }),
    ];
  };

  const renderDocxBlock = (block, { width = CONTENT_W, inCallout = false } = {}) => {
    switch (block.type) {
      case 'heading': {
        if (block.level === 2) {
          return [new Paragraph({
            heading: HeadingLevel.HEADING_2,
            keepNext: true,
            spacing: { before: inCallout ? 100 : 280, after: 100 },
            border: inCallout ? undefined : { left: border(PALETTE.brand, 18), bottom: border(PALETTE.line, 4) },
            indent: inCallout ? undefined : { left: 100 },
            children: toDocxRuns(block.runs, { font: 'Calibri', size: 28, color: PALETTE.ink, bold: true }),
          })];
        }
        if (block.level === 3) {
          return [new Paragraph({
            heading: HeadingLevel.HEADING_3,
            keepNext: true,
            spacing: { before: inCallout ? 80 : 220, after: 80 },
            children: toDocxRuns(block.runs, { font: 'Calibri', size: 24, color: PALETTE.brandDark, bold: true }),
          })];
        }
        return [new Paragraph({
          heading: HeadingLevel.HEADING_4,
          keepNext: true,
          spacing: { before: 160, after: 60 },
          children: toDocxRuns(block.runs, { font: 'Calibri', size: 21, color: PALETTE.ink, bold: true }),
        })];
      }
      case 'p':
        return [new Paragraph({
          spacing: { before: 0, after: inCallout ? 80 : 140, line: 310 },
          children: toDocxRuns(block.runs, { font: 'Georgia', size: inCallout ? 20 : 21, color: inCallout ? PALETTE.soft : PALETTE.ink, accentBold: inCallout }),
        })];
      case 'li': {
        const depth = Math.min(3, block.depth ?? 0);
        const left = 360 + depth * 300;
        const marker = block.ordered ? `${block.index}. ` : depth === 0 ? '•  ' : depth === 1 ? '◦  ' : '▪  ';
        return [new Paragraph({
          indent: { left, hanging: 240 },
          spacing: { before: 0, after: 75, line: 295 },
          children: [
            new TextRun({ text: marker, font: 'Calibri', size: 20, bold: Boolean(block.ordered), color: PALETTE.brand }),
            ...toDocxRuns(block.runs, { font: 'Georgia', size: 20, color: inCallout ? PALETTE.soft : PALETTE.ink, accentBold: inCallout }),
          ],
        })];
      }
      case 'code': {
        const lines = String(block.text ?? '').split('\n');
        const codeChildren = [];
        if (block.language) {
          codeChildren.push(new Paragraph({
            spacing: { before: 0, after: 80 },
            border: { bottom: border(PALETTE.codeBorder, 4) },
            children: [new TextRun({ text: block.language.toUpperCase(), font: 'Calibri', size: 15, bold: true, color: PALETTE.codeMuted })],
          }));
        }
        for (const line of lines) {
          codeChildren.push(new Paragraph({
            spacing: { before: 0, after: 20, line: 250 },
            children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 17, color: PALETTE.codeText })],
          }));
        }
        return renderCard(codeChildren, { fill: PALETTE.codeBg, borderColor: PALETTE.codeBorder, width, pad: 130, cantSplit: lines.length <= 28, spaceAfter: 160 });
      }
      case 'table':
        return renderDocxTable(block, width);
      case 'rule':
        return [new Paragraph({ text: '', border: { bottom: border(PALETTE.lineStrong, 6) }, spacing: { before: 120, after: 160 } })];
      case 'callout': {
        const inner = (block.blocks ?? []).flatMap((b) => renderDocxBlock(b, { width: width - 440, inCallout: true }));
        return renderCard(inner, { fill: PALETTE.brandSoft, borderColor: PALETTE.brandBorder, leftColor: PALETTE.brand, leftSize: 24, width, pad: 150, cantSplit: inner.length <= 8, spaceAfter: 160 });
      }
      case 'image': {
        const img = images.get(block.src);
        if (!img) {
          return renderCard([
            new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: 'FIGURE', font: 'Calibri', size: 14, bold: true, color: PALETTE.brand })] }),
            new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: block.alt, font: 'Calibri', size: 19, bold: true, color: PALETTE.ink })] }),
            ...(SAFE_LINK.test(block.src)
              ? [new Paragraph({ children: [new ExternalHyperlink({ link: block.src, children: [new TextRun({ text: block.src, font: 'Calibri', size: 16, color: PALETTE.brand, underline: { type: 'single' } })] })] })]
              : [new Paragraph({ children: [new TextRun({ text: 'View in Discenda module', font: 'Calibri', size: 16, italics: true, color: PALETTE.faint })] })]),
          ], { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, width, pad: 120, cantSplit: true, spaceAfter: 140 });
        }
        const maxPxW = Math.min(540, Math.round(width / 15) - 32);
        const maxPxH = 330;
        const scale = Math.min(1, maxPxW / img.width, maxPxH / img.height);
        return renderCard([
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [new ImageRun({ type: img.type, data: img.buffer, transformation: { width: Math.max(24, Math.round(img.width * scale)), height: Math.max(24, Math.round(img.height * scale)) }, altText: { title: block.alt, description: block.alt, name: block.alt } })],
          }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: block.alt, font: 'Calibri', size: 17, italics: true, color: PALETTE.faint })] }),
        ], { fill: PALETTE.white, borderColor: PALETTE.line, width, pad: 120, cantSplit: true, spaceAfter: 140 });
      }
      case 'embed':
        return renderCard([
          new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: 'VIDEO RESOURCE', font: 'Calibri', size: 14, bold: true, color: PALETTE.brand })] }),
          new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: block.title, font: 'Calibri', size: 19, bold: true, color: PALETTE.ink })] }),
          new Paragraph({ children: [new ExternalHyperlink({ link: block.src, children: [new TextRun({ text: block.src, font: 'Calibri', size: 16, color: PALETTE.brand, underline: { type: 'single' } })] })] }),
        ], { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, width, pad: 120, cantSplit: true, spaceAfter: 140 });
      default:
        return [];
    }
  };

  const renderDocxVisual = (visual) => renderVisualGuideDocx(visual, { PALETTE, CONTENT_W, images, renderCard });

  const renderDocxQuickCheck = (check) => {
    const innerW = CONTENT_W - 420;
    const body = [
      new Paragraph({ spacing: { after: 100 }, children: [pillRun('Quick check · Self-assessment', { size: 14 })] }),
      new Paragraph({ spacing: { after: 100 }, children: [new TextRun({ text: check.prompt, font: 'Calibri', size: 21, bold: true, color: PALETTE.ink })] }),
      ...check.options.map((opt, i) => new Paragraph({
        indent: { left: 260, hanging: 220 },
        spacing: { after: 60 },
        children: [
          new TextRun({ text: `${String.fromCharCode(65 + i)}.  `, font: 'Calibri', size: 19, bold: true, color: PALETTE.brand }),
          new TextRun({ text: opt, font: 'Calibri', size: 19, color: PALETTE.ink }),
        ],
      })),
    ];
    if (m.includeAnswers) {
      body.push(...renderCard([
        new Paragraph({
          spacing: { after: check.explanation ? 40 : 0 },
          children: [new TextRun({ text: `Answer Key: ${String.fromCharCode(65 + check.correctIndex)} — ${check.options[check.correctIndex] ?? ''}`, font: 'Calibri', size: 18, bold: true, color: PALETTE.okFg })],
        }),
        ...(check.explanation ? [new Paragraph({ children: [new TextRun({ text: check.explanation, font: 'Calibri', size: 17, color: PALETTE.ink })] })] : []),
      ], { fill: PALETTE.okBg, borderColor: PALETTE.okBorder, leftColor: PALETTE.okFg, leftSize: 18, width: innerW, pad: 100, cantSplit: true, spaceAfter: 0 }));
    }
    return renderCard(body, { fill: PALETTE.brandTint, borderColor: PALETTE.brandBorder, pad: 160, cantSplit: true, spaceAfter: 180 });
  };

  const renderDocxResources = (heading, items) => {
    if (!items.length) return [];
    return [
      new Paragraph({ spacing: { before: 180, after: 80 }, keepNext: true, children: [new TextRun({ text: heading.toUpperCase(), font: 'Calibri', size: 16, bold: true, color: PALETTE.faint })] }),
      ...items.map((r) => new Paragraph({
        indent: { left: 180 },
        spacing: { after: 65 },
        children: [
          pillRun(r.type === 'FILE' ? 'File' : r.type === 'VIDEO' ? 'Video' : 'Link', { size: 13 }),
          new TextRun({ text: `  ${r.title}`, font: 'Calibri', size: 19, bold: true, color: PALETTE.ink }),
          ...(r.url
            ? [new TextRun({ text: ' — ', font: 'Calibri', size: 17, color: PALETTE.faint }), new ExternalHyperlink({ link: r.url, children: [new TextRun({ text: r.url, font: 'Calibri', size: 17, color: PALETTE.brand, underline: { type: 'single' } })] })]
            : r.fileName ? [new TextRun({ text: ` (${r.fileName})`, font: 'Calibri', size: 17, color: PALETTE.faint })] : []),
        ],
      })),
    ];
  };

  const sectionBanner = (eyebrow, title, { subtitle, pills = [], objectives = [], pageBreakBefore = true } = {}) => {
    const out = [
      new Paragraph({
        pageBreakBefore,
        keepNext: true,
        spacing: { before: 0, after: 80 },
        children: [
          new TextRun({ text: eyebrow.toUpperCase(), font: 'Calibri', size: 17, bold: true, color: PALETTE.brand }),
          ...pills.flatMap((p) => [new TextRun({ text: '   ', font: 'Calibri', size: 16 }), pillRun(p.label, p)]),
          ...(subtitle ? [new TextRun({ text: `   ${subtitle}`, font: 'Calibri', size: 17, color: PALETTE.faint })] : []),
        ],
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        keepNext: true,
        spacing: { before: 0, after: 180 },
        border: { bottom: border(PALETTE.brand, 14) },
        children: [new TextRun({ text: title, font: 'Calibri', size: 38, bold: true, color: PALETTE.ink })],
      }),
    ];
    if (objectives.length) {
      out.push(...renderCard([
        new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'CHAPTER OBJECTIVES', font: 'Calibri', size: 15, bold: true, color: PALETTE.brandDark })] }),
        ...objectives.map((o) => new Paragraph({
          indent: { left: 220, hanging: 180 },
          spacing: { after: 40 },
          children: [
            new TextRun({ text: '•  ', font: 'Calibri', size: 18, bold: true, color: PALETTE.brand }),
            new TextRun({ text: o, font: 'Calibri', size: 18, color: PALETTE.soft }),
          ],
        })),
      ], { fill: PALETTE.raised, borderColor: PALETTE.line, pad: 120, cantSplit: true, spaceAfter: 180 }));
    }
    return out;
  };

  const children = [];

  // ── COVER PAGE ────────────────────────────────────────────────────────────
  // Top accent bar
  children.push(new Paragraph({ text: '', border: { top: border(PALETTE.brand, 36) }, spacing: { before: 0, after: 180 } }));

  if (m.institution) {
    children.push(new Paragraph({
      spacing: { after: 140 },
      children: [new TextRun({ text: m.institution.toUpperCase(), font: 'Calibri', size: 17, bold: true, color: PALETTE.faint })],
    }));
  }

  const badge = STATUS_BADGES[m.status];
  children.push(new Paragraph({
    spacing: { after: 220 },
    children: [
      pillRun('Learning module', { size: 16 }),
      ...(badge ? [new TextRun({ text: '  ' }), pillRun(badge.label, { fg: badge.fg, bg: badge.bg, size: 16 })] : []),
      ...(m.source === 'AI' && !m.status.startsWith('AI_') ? [new TextRun({ text: '  ' }), pillRun('AI-assisted', { fg: PALETTE.brand, bg: PALETTE.brandTint, size: 16 })] : []),
    ],
  }));

  children.push(new Paragraph({
    heading: HeadingLevel.TITLE,
    spacing: { before: 0, after: 140 },
    border: { bottom: border(PALETTE.brand, 18) },
    children: [new TextRun({ text: m.title, font: 'Calibri', size: 52, bold: true, color: PALETTE.ink })],
  }));

  if (m.overview) {
    children.push(new Paragraph({
      spacing: { before: 140, after: 220, line: 320 },
      children: [new TextRun({ text: m.overview, font: 'Georgia', size: 22, color: PALETTE.soft })],
    }));
  }

  // Metadata 2-column grid
  const metaEntries = buildMetaEntries(m);
  if (metaEntries.length) {
    const half = Math.floor(CONTENT_W / 2);
    const metaRows = [];
    for (let i = 0; i < metaEntries.length; i += 2) {
      const pair = [metaEntries[i], metaEntries[i + 1] ?? null];
      metaRows.push(new TableRow({
        cantSplit: true,
        children: pair.map((item, cIdx) => new TableCell({
          width: { size: cIdx === 0 ? half : CONTENT_W - half, type: WidthType.DXA },
          shading: shade(PALETTE.raised),
          borders: {
            top: i === 0 ? border(PALETTE.line, 6) : NO_BORDER,
            bottom: i + 2 >= metaEntries.length ? border(PALETTE.line, 6) : NO_BORDER,
            left: cIdx === 0 ? border(PALETTE.line, 6) : NO_BORDER,
            right: cIdx === 1 ? border(PALETTE.line, 6) : NO_BORDER,
          },
          margins: { top: 100, bottom: 100, left: 160, right: 160 },
          children: item ? [
            new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: item.label.toUpperCase(), font: 'Calibri', size: 14, bold: true, color: PALETTE.faint })] }),
            new Paragraph({ children: [new TextRun({ text: item.value, font: 'Calibri', size: 19, bold: true, color: PALETTE.ink })] }),
          ] : [new Paragraph({ text: '' })],
        })),
      }));
    }
    children.push(
      new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: [half, CONTENT_W - half], layout: TableLayoutType.FIXED, rows: metaRows }),
      new Paragraph({ text: '', spacing: { before: 0, after: 200, line: 40 } }),
    );
  }

  // Learning objectives card
  if (m.objectives.length) {
    children.push(...renderCard([
      new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: 'LEARNING OBJECTIVES', font: 'Calibri', size: 16, bold: true, color: PALETTE.brandDark })] }),
      new Paragraph({ spacing: { after: 90 }, children: [new TextRun({ text: 'By the end of this module, you should be able to:', font: 'Calibri', size: 17, color: PALETTE.soft })] }),
      ...m.objectives.map((o, i) => new Paragraph({
        indent: { left: 280, hanging: 220 },
        spacing: { after: 60, line: 270 },
        children: [
          new TextRun({ text: `${i + 1}.  `, font: 'Calibri', size: 19, bold: true, color: PALETTE.brand }),
          new TextRun({ text: o, font: 'Georgia', size: 20, color: PALETTE.ink }),
        ],
      })),
    ], { fill: PALETTE.brandTint, borderColor: PALETTE.brandBorder, leftColor: PALETTE.brand, leftSize: 24, pad: 160, cantSplit: m.objectives.length <= 10, spaceAfter: 200 }));
  }

  // Contents table
  const tocRows = buildTocEntries(m);
  if (tocRows.length) {
    children.push(new Paragraph({ spacing: { before: 60, after: 90 }, keepNext: true, children: [new TextRun({ text: 'CONTENTS OF THIS MODULE', font: 'Calibri', size: 16, bold: true, color: PALETTE.faint })] }));
    const numW = 620;
    const metaW = 2400;
    const titleW = CONTENT_W - numW - metaW;
    children.push(
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [numW, titleW, metaW],
        layout: TableLayoutType.FIXED,
        rows: tocRows.map((row, i) => new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: numW, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading: shade(i % 2 === 0 ? PALETTE.zebra : PALETTE.white),
              borders: { top: i === 0 ? border(PALETTE.lineStrong, 6) : NO_BORDER, bottom: border(PALETTE.line, 4), left: NO_BORDER, right: NO_BORDER },
              margins: { top: 80, bottom: 80, left: 80, right: 60 },
              children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: ` ${row.badge} `, font: 'Calibri', size: 17, bold: true, color: PALETTE.brand, shading: shade(PALETTE.brandSoft) })] })],
            }),
            new TableCell({
              width: { size: titleW, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading: shade(i % 2 === 0 ? PALETTE.zebra : PALETTE.white),
              borders: { top: i === 0 ? border(PALETTE.lineStrong, 6) : NO_BORDER, bottom: border(PALETTE.line, 4), left: NO_BORDER, right: NO_BORDER },
              margins: { top: 80, bottom: 80, left: 100, right: 100 },
              children: [new Paragraph({ children: [new TextRun({ text: row.title, font: 'Calibri', size: 20, bold: true, color: PALETTE.ink })] })],
            }),
            new TableCell({
              width: { size: metaW, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading: shade(i % 2 === 0 ? PALETTE.zebra : PALETTE.white),
              borders: { top: i === 0 ? border(PALETTE.lineStrong, 6) : NO_BORDER, bottom: border(PALETTE.line, 4), left: NO_BORDER, right: NO_BORDER },
              margins: { top: 80, bottom: 80, left: 60, right: 100 },
              children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: row.meta, font: 'Calibri', size: 16, color: PALETTE.faint })] })],
            }),
          ],
        })),
      }),
      new Paragraph({ text: '', spacing: { before: 0, after: 200, line: 40 } }),
    );
  } else {
    children.push(new Paragraph({ spacing: { before: 100, after: 200 }, children: [new TextRun({ text: 'No chapters have been added to this module yet.', font: 'Calibri', size: 19, italics: true, color: PALETTE.faint })] }));
  }

  if (m.notice) {
    children.push(...renderCard([
      new Paragraph({ children: [new TextRun({ text: m.notice, font: 'Calibri', size: 18, color: PALETTE.warnFg })] }),
    ], { fill: PALETTE.warnBg, borderColor: PALETTE.warnBorder, leftColor: PALETTE.warnFg, leftSize: 18, pad: 120, cantSplit: true, spaceAfter: 0 }));
  }

  // ── CHAPTERS ──────────────────────────────────────────────────────────────
  m.chapters.forEach((ch, idx) => {
    const pills = [{ label: kindLabel(ch.kind), size: 14 }];
    if (ch.status === 'DRAFT') pills.push({ label: 'Draft', fg: PALETTE.warnFg, bg: PALETTE.warnBg, size: 14 });
    children.push(...sectionBanner(`Chapter ${ch.number} of ${m.chapters.length}`, ch.title, {
      pills,
      subtitle: ch.estimatedMinutes ? `~${ch.estimatedMinutes} min read` : '',
      objectives: ch.objectives,
      pageBreakBefore: true,
    }));
    const blocks = parsedChapters[idx];
    if (blocks.length === 0 && !ch.visual && !ch.selfCheck && !ch.resources.length) {
      children.push(new Paragraph({ children: [new TextRun({ text: 'This chapter has no written content yet.', font: 'Calibri', size: 19, italics: true, color: PALETTE.faint })] }));
    } else {
      for (const block of blocks) children.push(...renderDocxBlock(block));
    }
    if (ch.visual) children.push(...renderDocxVisual(ch.visual));
    if (ch.selfCheck) children.push(...renderDocxQuickCheck(ch.selfCheck));
    if (ch.resources.length) children.push(...renderDocxResources('Chapter attachments', ch.resources));
  });

  // ── PRACTICE ACTIVITIES ───────────────────────────────────────────────────
  if (m.activities.length) {
    children.push(...sectionBanner('Applied learning', 'Practice Activities', {
      pills: [{ label: plural(m.activities.length, 'activity', 'activities'), size: 14 }],
      pageBreakBefore: true,
    }));
    m.activities.forEach((act, idx) => {
      const body = [
        new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: `ACTIVITY ${idx + 1}`, font: 'Calibri', size: 15, bold: true, color: PALETTE.brand })] }),
        new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: act.title, font: 'Calibri', size: 22, bold: true, color: PALETTE.ink })] }),
      ];
      for (const para of act.instructions.split(/\n{2,}/).filter(Boolean)) {
        body.push(new Paragraph({ spacing: { after: 80, line: 290 }, children: [new TextRun({ text: para, font: 'Georgia', size: 20, color: PALETTE.ink })] }));
      }
      children.push(...renderCard(body, { fill: PALETTE.white, borderColor: PALETTE.lineStrong, leftColor: PALETTE.brand, leftSize: 20, pad: 150, cantSplit: true, spaceAfter: 160 }));
    });
  }

  // ── ASSESSMENT (DRAFT) ────────────────────────────────────────────────────
  if (m.assessment.length) {
    children.push(...sectionBanner('Check for mastery', 'Assessment (Draft)', {
      pills: [{ label: plural(m.assessment.length, 'question'), size: 14 }],
      subtitle: m.status.startsWith('AI_') ? 'Review and edit before administering' : '',
      pageBreakBefore: true,
    }));
    m.assessment.forEach((q, idx) => {
      const type = String(q.type ?? '').toUpperCase();
      const typeLabel = QUESTION_TYPE_LABELS[type] ?? type;
      const pts = Number.isFinite(Number(q.points)) ? `${Number(q.points)} pt${Number(q.points) === 1 ? '' : 's'}` : '';
      const stem = plainText(q.text ?? '', 2000);
      children.push(new Paragraph({
        keepNext: true,
        spacing: { before: 140, after: 50 },
        children: [
          new TextRun({ text: `${idx + 1}.  `, font: 'Calibri', size: 20, bold: true, color: PALETTE.brand }),
          pillRun(typeLabel, { fg: PALETTE.faint, bg: PALETTE.raised, size: 13 }),
          ...(pts ? [new TextRun({ text: `  ${pts}`, font: 'Calibri', size: 16, color: PALETTE.faint })] : []),
        ],
      }));
      children.push(new Paragraph({
        indent: { left: 320 },
        spacing: { after: 60, line: 280 },
        children: [new TextRun({ text: stem, font: 'Georgia', size: 20, color: PALETTE.ink })],
      }));
      if (type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_RESPONSE') {
        for (const [ci, choice] of (q.choices ?? []).entries()) {
          children.push(new Paragraph({
            indent: { left: 540, hanging: 220 },
            spacing: { after: 40 },
            children: [
              new TextRun({ text: `${String.fromCharCode(65 + ci)}.  `, font: 'Calibri', size: 19, bold: true, color: PALETTE.soft }),
              new TextRun({ text: plainText(choice?.text ?? '', 500), font: 'Georgia', size: 19, color: PALETTE.ink }),
            ],
          }));
        }
      } else if (type === 'TRUE_FALSE') {
        children.push(new Paragraph({ indent: { left: 380 }, spacing: { after: 60 }, children: [new TextRun({ text: 'A. True     B. False', font: 'Calibri', size: 19, color: PALETTE.soft })] }));
      } else if (type === 'MATCHING' && Array.isArray(q.pairs)) {
        const half = Math.floor((CONTENT_W - 360) / 2);
        children.push(new Table({
          width: { size: CONTENT_W - 360, type: WidthType.DXA },
          columnWidths: [half, CONTENT_W - 360 - half],
          layout: TableLayoutType.FIXED,
          indent: { size: 360, type: WidthType.DXA },
          rows: q.pairs.map((pair, pi) => new TableRow({
            cantSplit: true,
            children: [
              new TableCell({ width: { size: half, type: WidthType.DXA }, borders: noBorders(), margins: { top: 30, bottom: 30, left: 40, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: `${pi + 1}. ${pair.left ?? ''}`, font: 'Georgia', size: 19 })] })] }),
              new TableCell({ width: { size: CONTENT_W - 360 - half, type: WidthType.DXA }, borders: noBorders(), margins: { top: 30, bottom: 30, left: 80, right: 40 }, children: [new Paragraph({ children: [new TextRun({ text: `${String.fromCharCode(65 + pi)}. ${pair.right ?? ''}`, font: 'Georgia', size: 19 })] })] }),
            ],
          })),
        }));
      } else if (type === 'ORDERING' && Array.isArray(q.items)) {
        for (const [oi, item] of q.items.entries()) {
          children.push(new Paragraph({ indent: { left: 380 }, spacing: { after: 40 }, children: [new TextRun({ text: `☐  ${String.fromCharCode(65 + oi)}. ${item}`, font: 'Georgia', size: 19 })] }));
        }
      } else if (type === 'ESSAY' || type === 'SHORT_ANSWER' || type === 'IDENTIFICATION') {
        const lines = type === 'ESSAY' ? 4 : type === 'SHORT_ANSWER' ? 2 : 1;
        for (let l = 0; l < lines; l += 1) {
          children.push(new Paragraph({ indent: { left: 360, right: 120 }, spacing: { before: 160, after: 0 }, border: { bottom: border(PALETTE.lineStrong, 4) }, text: '' }));
        }
      }
    });

    if (m.includeAnswers) {
      children.push(new Paragraph({ spacing: { before: 280, after: 100 }, keepNext: true, children: [pillRun('Instructor answer key', { fg: PALETTE.okFg, bg: PALETTE.okBg, size: 15 })] }));
      m.assessment.forEach((q, idx) => {
        const ans = answerSummaryFor(q);
        const exp = cleanStr(q.explanation, 500);
        children.push(new Paragraph({
          indent: { left: 260, hanging: 220 },
          spacing: { after: 55 },
          children: [
            new TextRun({ text: `${idx + 1}.  `, font: 'Calibri', size: 18, bold: true, color: PALETTE.okFg }),
            new TextRun({ text: ans, font: 'Calibri', size: 18, bold: true, color: PALETTE.ink }),
            ...(exp ? [new TextRun({ text: ` — ${exp}`, font: 'Calibri', size: 17, italics: true, color: PALETTE.soft })] : []),
          ],
        }));
      });
    }
  }

  // ── MODULE RESOURCES & REFERENCES ─────────────────────────────────────────
  if (m.resources.length) {
    children.push(...sectionBanner('Supporting materials', 'Module Resources', { pageBreakBefore: true }));
    children.push(...renderDocxResources('Files and links', m.resources));
  }
  if (m.references.length) {
    children.push(...sectionBanner('Sources', 'References', { pageBreakBefore: !m.resources.length }));
    m.references.forEach((ref, idx) => {
      children.push(new Paragraph({
        indent: { left: 320, hanging: 240 },
        spacing: { after: 70, line: 270 },
        children: [
          new TextRun({ text: `${idx + 1}.  `, font: 'Calibri', size: 18, bold: true, color: PALETTE.brand }),
          new TextRun({ text: ref, font: 'Georgia', size: 19, color: PALETTE.soft }),
        ],
      }));
    });
  }

  const headerLeft = (m.courseCode || m.institution || 'Learning Module').toUpperCase();
  const headerRight = m.title.length > 68 ? `${m.title.slice(0, 67).trimEnd()}…` : m.title;

  const runningHeader = new Header({
    children: [
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
        border: { bottom: border(PALETTE.line, 4) },
        spacing: { after: 80 },
        children: [
          new TextRun({ text: headerLeft, font: 'Calibri', size: 15, bold: true, color: PALETTE.brand }),
          new TextRun({ text: `\t${headerRight}`, font: 'Calibri', size: 15, color: PALETTE.faint }),
        ],
      }),
    ],
  });

  const makeFooter = () => new Footer({
    children: [
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
        border: { top: border(PALETTE.line, 4) },
        spacing: { before: 80 },
        children: [
          new TextRun({ text: m.footer, font: 'Calibri', size: 15, color: PALETTE.faint }),
          new TextRun({ text: '\tPage ', font: 'Calibri', size: 15, color: PALETTE.faint }),
          new TextRun({ children: [PageNumber.CURRENT], font: 'Calibri', size: 15, bold: true, color: PALETTE.faint }),
          new TextRun({ text: ' of ', font: 'Calibri', size: 15, color: PALETTE.faint }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], font: 'Calibri', size: 15, bold: true, color: PALETTE.faint }),
        ],
      }),
    ],
  });

  const doc = new Document({
    creator: m.instructor || 'Discenda',
    title: m.title,
    subject: m.courseSummary || m.topic || 'Learning Module',
    styles: {
      default: {
        document: {
          run: { font: 'Georgia', size: 21, color: PALETTE.ink },
        },
      },
    },
    sections: [
      {
        properties: {
          titlePage: true,
          page: {
            size: { width: PAGE_W, height: PAGE_H },
            margin: { top: 1008, bottom: 1008, left: MARGIN_X, right: MARGIN_X, header: 480, footer: 480 },
          },
        },
        headers: {
          first: new Header({ children: [] }),
          default: runningHeader,
        },
        footers: {
          first: makeFooter(),
          default: makeFooter(),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/** Build a PDF or DOCX buffer + metadata for a normalized or raw module document. */
export async function buildModuleExport(rawModule, format, options = {}) {
  const normalized = normalizeModuleDoc(rawModule);
  if (format === 'docx') {
    return { buffer: await buildModuleDocx(normalized, options), mime: DOCX_MIME, ext: 'docx', title: normalized.title };
  }
  return { buffer: await buildModulePdf(normalized, options), mime: PDF_MIME, ext: 'pdf', title: normalized.title };
}
