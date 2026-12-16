// Shared validation, normalisation, strict SVG sanitisation, and AI prompt specification for
// lesson visual guides (diagrams, charts, custom static SVG illustrations, and uploaded images).
// Stored inside Lesson.visual (Json?) and AIGeneratedModule.generatedContent.lessons[].visual.
import { Parser } from 'htmlparser2';
import { z } from 'zod';
import { plainText } from './sanitize.js';

export const VISUAL_TYPES = Object.freeze([
  'process',
  'cycle',
  'comparison',
  'hierarchy',
  'layers',
  'concept_map',
  'timeline',
  'chart',
  'illustration',
  'image',
]);

const SAFE_ID = /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,63}$/;
export const SAFE_FILE_ID = /^[a-zA-Z0-9_-]{8,64}$/;
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|none|transparent|currentColor|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\)|[a-zA-Z]{3,20}|url\(#([a-zA-Z_][a-zA-Z0-9_.:-]{0,63})\))$/;
const SAFE_NUMBER_OR_PCT = /^-?\d+(?:\.\d+)?(?:%|px|pt|em)?$/;
const SAFE_POINTS = /^[\d\s.,+-]+$/;
const SAFE_PATH = /^[MmZzLlHhVvCcSsQqTtAa\d\s.,eE+-]+$/;
const SAFE_TRANSFORM = /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[\d\s.,eE+-]+\s*\))+$/;
const SAFE_DASH = /^[\d\s.,]+$|^none$/;
const SAFE_FONT_FAMILY = /^[a-zA-Z0-9\s,'"-]{1,120}$/;
const SAFE_LOCAL_URL = /^url\(#([a-zA-Z_][a-zA-Z0-9_.:-]{0,63})\)$/;
const SAFE_VIEWBOX = /^\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)\s*$/;

const MAX_SVG_BYTES = 24_000;
const MAX_SVG_ELEMENTS = 140;

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'marker',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan',
  'title', 'desc',
]);

const DRAWABLE_SVG_TAGS = new Set([
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path',
]);

const SKIP_SVG_SUBTREE = new Set([
  'script', 'style', 'foreignobject', 'iframe', 'object', 'embed', 'use', 'image', 'a',
  'animate', 'animatetransform', 'animatemotion', 'set', 'audio', 'video', 'canvas',
  'link', 'meta', 'filter', 'feimage', 'handler',
]);

const CANONICAL_SVG_TAG = new Map([...ALLOWED_SVG_TAGS].map((tag) => [tag.toLowerCase(), tag]));

const COMMON_ATTRS = new Set([
  'id', 'transform', 'opacity', 'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'clip-path',
]);

const TAG_ATTRS = {
  svg: new Set(['viewBox', 'width', 'height', 'preserveAspectRatio']),
  g: new Set([]),
  defs: new Set([]),
  linearGradient: new Set(['x1', 'y1', 'x2', 'y2', 'gradientUnits', 'gradientTransform']),
  radialGradient: new Set(['cx', 'cy', 'r', 'fx', 'fy', 'gradientUnits', 'gradientTransform']),
  stop: new Set(['offset', 'stop-color', 'stop-opacity']),
  clipPath: new Set(['clipPathUnits']),
  marker: new Set(['viewBox', 'refX', 'refY', 'markerWidth', 'markerHeight', 'orient', 'markerUnits']),
  rect: new Set(['x', 'y', 'width', 'height', 'rx', 'ry']),
  circle: new Set(['cx', 'cy', 'r']),
  ellipse: new Set(['cx', 'cy', 'rx', 'ry']),
  line: new Set(['x1', 'y1', 'x2', 'y2', 'marker-start', 'marker-mid', 'marker-end']),
  polyline: new Set(['points', 'marker-start', 'marker-mid', 'marker-end']),
  polygon: new Set(['points']),
  path: new Set(['d', 'marker-start', 'marker-mid', 'marker-end']),
  text: new Set(['x', 'y', 'dx', 'dy', 'text-anchor', 'dominant-baseline', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'textLength']),
  tspan: new Set(['x', 'y', 'dx', 'dy', 'text-anchor', 'dominant-baseline', 'font-size', 'font-weight', 'font-style']),
  title: new Set([]),
  desc: new Set([]),
};

const CANONICAL_ATTR_NAMES = new Map();
for (const attrSet of [COMMON_ATTRS, ...Object.values(TAG_ATTRS)]) {
  for (const name of attrSet) CANONICAL_ATTR_NAMES.set(name.toLowerCase(), name);
}

const ENUM_ATTRS = {
  'fill-rule': new Set(['nonzero', 'evenodd']),
  'stroke-linecap': new Set(['butt', 'round', 'square']),
  'stroke-linejoin': new Set(['miter', 'round', 'bevel']),
  gradientUnits: new Set(['userSpaceOnUse', 'objectBoundingBox']),
  clipPathUnits: new Set(['userSpaceOnUse', 'objectBoundingBox']),
  markerUnits: new Set(['strokeWidth', 'userSpaceOnUse']),
  'text-anchor': new Set(['start', 'middle', 'end']),
  'dominant-baseline': new Set(['auto', 'middle', 'central', 'hanging', 'text-before-edge', 'text-after-edge', 'alphabetic']),
  'font-style': new Set(['normal', 'italic', 'oblique']),
  preserveAspectRatio: new Set(['none', 'xMidYMid meet', 'xMidYMid slice', 'xMinYMid meet', 'xMidYMin meet']),
};

const SELF_CLOSING_SVG = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'stop']);

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeSvgAttr(tag, rawName, rawValue) {
  const lower = rawName.toLowerCase();
  if (lower.startsWith('on') || lower === 'style' || lower === 'href' || lower.endsWith(':href') || lower === 'xmlns') return null;
  const canonical = CANONICAL_ATTR_NAMES.get(lower);
  if (!canonical) return null;
  if (!COMMON_ATTRS.has(canonical) && !TAG_ATTRS[tag]?.has(canonical)) return null;

  const val = String(rawValue ?? '').trim();
  if (!val || /javascript:|data:|vbscript:|expression\s*\(|@import/i.test(val)) return null;

  if (canonical === 'id') return SAFE_ID.test(val) ? [canonical, val] : null;
  if (canonical === 'viewBox') {
    const m = SAFE_VIEWBOX.exec(val);
    if (!m) return null;
    const x = Number(m[1]);
    const y = Number(m[2]);
    const w = Number(m[3]);
    const h = Number(m[4]);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || w > 2400 || h > 2400) return null;
    return [canonical, `${x} ${y} ${w} ${h}`];
  }
  if (canonical === 'fill' || canonical === 'stroke' || canonical === 'stop-color') {
    if (canonical === 'stop-color' && val.startsWith('url(')) return null;
    return SAFE_COLOR.test(val) ? [canonical, val] : null;
  }
  if (canonical === 'clip-path' || canonical === 'marker-start' || canonical === 'marker-mid' || canonical === 'marker-end') {
    return SAFE_LOCAL_URL.test(val) ? [canonical, val] : null;
  }
  if (canonical === 'd') return val.length <= 4000 && SAFE_PATH.test(val) ? [canonical, val] : null;
  if (canonical === 'points') return val.length <= 2000 && SAFE_POINTS.test(val) ? [canonical, val] : null;
  if (canonical === 'transform' || canonical === 'gradientTransform') return val.length <= 200 && SAFE_TRANSFORM.test(val) ? [canonical, val] : null;
  if (canonical === 'stroke-dasharray') return SAFE_DASH.test(val) ? [canonical, val] : null;
  if (canonical === 'font-family') return SAFE_FONT_FAMILY.test(val) ? [canonical, val] : null;
  if (canonical === 'font-weight') return /^(normal|bold|bolder|lighter|[1-9]00)$/.test(val) ? [canonical, val] : null;
  if (canonical === 'orient') return /^(auto|auto-start-reverse|-?\d+(?:\.\d+)?(?:deg)?)$/.test(val) ? [canonical, val] : null;
  if (ENUM_ATTRS[canonical]) return ENUM_ATTRS[canonical].has(val) ? [canonical, val] : null;
  if (canonical === 'opacity' || canonical === 'fill-opacity' || canonical === 'stroke-opacity' || canonical === 'stop-opacity') {
    const num = Number(val);
    return Number.isFinite(num) && num >= 0 && num <= 1 ? [canonical, String(num)] : null;
  }
  if (SAFE_NUMBER_OR_PCT.test(val)) return [canonical, val];
  return null;
}

/**
 * Strictly sanitises a static inline SVG illustration using an element/attribute allowlist.
 * Returns a clean, self-contained `<svg ...>...</svg>` string or `null` when unsafe/empty.
 */
export function sanitizeSvg(raw) {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim().replace(/^```(?:svg|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = trimmed.search(/<svg\b/i);
  const end = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return null;
  trimmed = trimmed.slice(start, end + 6);
  if (trimmed.length > MAX_SVG_BYTES) return null;

  let insideRoot = false;
  let rootDone = false;
  let rootDepth = 0;
  let skipDepth = 0;
  let elementCount = 0;
  let drawableCount = 0;
  const openStack = [];
  const out = [];
  let rootViewBox = null;
  let rootWidth = null;
  let rootHeight = null;

  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        if (rootDone) return;
        const lower = rawName.toLowerCase();
        if (!insideRoot) {
          if (lower !== 'svg') return;
          insideRoot = true;
          rootDepth = 1;
        } else {
          rootDepth += 1;
        }
        if (skipDepth > 0 || SKIP_SVG_SUBTREE.has(lower)) {
          skipDepth += 1;
          return;
        }
        const tag = CANONICAL_SVG_TAG.get(lower);
        if (!tag || (tag === 'svg' && openStack.length > 0)) {
          skipDepth += 1;
          return;
        }
        elementCount += 1;
        if (elementCount > MAX_SVG_ELEMENTS) {
          skipDepth += 1;
          return;
        }
        if (DRAWABLE_SVG_TAGS.has(tag)) drawableCount += 1;

        const cleanAttrs = [];
        const seen = new Set();
        for (const [k, v] of Object.entries(attribs ?? {})) {
          const cleaned = sanitizeSvgAttr(tag, k, v);
          if (!cleaned || seen.has(cleaned[0])) continue;
          seen.add(cleaned[0]);
          if (tag === 'svg') {
            if (cleaned[0] === 'viewBox') rootViewBox = cleaned[1];
            else if (cleaned[0] === 'width') rootWidth = Number.parseFloat(cleaned[1]);
            else if (cleaned[0] === 'height') rootHeight = Number.parseFloat(cleaned[1]);
            else cleanAttrs.push(cleaned);
          } else {
            cleanAttrs.push(cleaned);
          }
        }

        if (tag === 'svg') {
          if (!rootViewBox) {
            const w = Number.isFinite(rootWidth) && rootWidth > 0 && rootWidth <= 2400 ? rootWidth : 640;
            const h = Number.isFinite(rootHeight) && rootHeight > 0 && rootHeight <= 2400 ? rootHeight : 360;
            rootViewBox = `0 0 ${w} ${h}`;
          }
          const [, , vbW, vbH] = rootViewBox.split(' ').map(Number);
          cleanAttrs.unshift(['xmlns', 'http://www.w3.org/2000/svg'], ['viewBox', rootViewBox], ['width', String(vbW)], ['height', String(vbH)]);
        }

        const attrStr = cleanAttrs.map(([k, v]) => ` ${k}="${escapeXml(v)}"`).join('');
        if (SELF_CLOSING_SVG.has(tag)) {
          out.push(`<${tag}${attrStr}/>`);
          openStack.push({ tag, selfClosing: true });
        } else {
          out.push(`<${tag}${attrStr}>`);
          openStack.push({ tag, selfClosing: false });
        }
      },
      ontext(text) {
        if (!insideRoot || rootDone || skipDepth > 0 || openStack.length === 0) return;
        const current = openStack[openStack.length - 1];
        if (!current || !['text', 'tspan', 'title', 'desc'].includes(current.tag)) return;
        // Strip C0 control chars except whitespace.
        // eslint-disable-next-line no-control-regex
        const cleaned = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
        if (cleaned) out.push(escapeXml(cleaned));
      },
      onclosetag() {
        if (!insideRoot || rootDone) return;
        if (skipDepth > 0) {
          skipDepth -= 1;
        } else {
          const popped = openStack.pop();
          if (popped && !popped.selfClosing) out.push(`</${popped.tag}>`);
        }
        rootDepth -= 1;
        if (rootDepth <= 0) {
          rootDone = true;
        }
      },
    },
    { xmlMode: true, decodeEntities: true },
  );

  try {
    parser.write(trimmed);
    parser.end();
  } catch {
    return null;
  }

  if (!rootDone || drawableCount < 2 || openStack.length !== 0) return null;
  const result = out.join('');
  return result.length <= MAX_SVG_BYTES ? result : null;
}

export function parseSvgViewBox(svg) {
  const m = /viewBox="([^"]+)"/.exec(String(svg ?? ''));
  if (!m) return { x: 0, y: 0, width: 640, height: 360 };
  const parts = m[1].trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) {
    return { x: 0, y: 0, width: 640, height: 360 };
  }
  return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
}

/** Extract readable labels from a sanitised SVG for accessibility and DOCX figure notes. */
export function extractSvgLabels(svg, limit = 14) {
  const labels = [];
  const seen = new Set();
  for (const m of String(svg ?? '').matchAll(/<(?:text|title)\b[^>]*>([\s\S]*?)<\/(?:text|title)>/gi)) {
    const text = plainText(m[1].replace(/<[^>]+>/g, ' '), 120);
    if (!text || text.length < 2) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    labels.push(text);
    if (labels.length >= limit) break;
  }
  return labels;
}

// ── Zod schemas ──────────────────────────────────────────────────────────────
const reqText = (max) =>
  z.string().max(max * 4).transform((v) => plainText(v, max)).pipe(z.string().min(1).max(max));
const optText = (max) =>
  z.string().max(max * 4).optional().nullable().transform((v) => {
    const cleaned = plainText(v ?? '', max);
    return cleaned || undefined;
  });

const baseFields = {
  title: reqText(120),
  description: optText(320),
};

const processSchema = z.object({
  ...baseFields,
  type: z.literal('process').optional(),
  steps: z.array(reqText(180)).min(2).max(6),
  details: z.array(z.string().max(480).transform((v) => plainText(v, 160))).max(6).optional(),
}).transform((v) => {
  const out = { title: v.title, steps: v.steps };
  if (v.type) out.type = v.type;
  if (v.description) out.description = v.description;
  if (Array.isArray(v.details) && v.details.some(Boolean)) out.details = v.details.slice(0, v.steps.length);
  return out;
});

const cycleSchema = z.object({
  ...baseFields,
  type: z.literal('cycle'),
  center: optText(80),
  items: z.array(z.object({ label: reqText(90), note: optText(150) })).min(3).max(6),
});

const comparisonSchema = z.object({
  ...baseFields,
  type: z.literal('comparison'),
  columns: z.array(z.object({
    heading: reqText(80),
    badge: optText(40),
    points: z.array(reqText(180)).min(1).max(5),
  })).min(2).max(3),
});

const hierarchySchema = z.object({
  ...baseFields,
  type: z.literal('hierarchy'),
  root: z.object({ label: reqText(100), note: optText(140) }),
  branches: z.array(z.object({
    label: reqText(90),
    note: optText(140),
    children: z.array(reqText(100)).max(4).optional().default([]),
  })).min(2).max(5),
});

const layersSchema = z.object({
  ...baseFields,
  type: z.literal('layers'),
  style: z.enum(['stack', 'pyramid']).optional().default('stack'),
  layers: z.array(z.object({ label: reqText(90), detail: optText(180) })).min(3).max(6),
});

const conceptMapSchema = z.object({
  ...baseFields,
  type: z.literal('concept_map'),
  center: z.object({ label: reqText(90), note: optText(140) }),
  nodes: z.array(z.object({
    label: reqText(90),
    relation: optText(48),
    note: optText(150),
  })).min(3).max(6),
});

const timelineSchema = z.object({
  ...baseFields,
  type: z.literal('timeline'),
  events: z.array(z.object({
    label: reqText(40),
    title: reqText(100),
    detail: optText(160),
  })).min(2).max(6),
});

const chartSchema = z.object({
  ...baseFields,
  type: z.literal('chart'),
  unit: optText(24),
  bars: z.array(z.object({
    label: reqText(80),
    value: z.coerce.number().finite().min(0).max(1_000_000_000),
    note: optText(100),
  })).min(2).max(6).superRefine((bars, ctx) => {
    if (!bars.some((b) => b.value > 0)) {
      ctx.addIssue({ code: 'custom', message: 'At least one bar must be greater than zero.' });
    }
  }),
});

const illustrationSchema = z.object({
  ...baseFields,
  type: z.literal('illustration'),
  svg: z.string().min(20).max(MAX_SVG_BYTES + 200),
  alt: optText(300),
  caption: optText(240),
}).transform((v, ctx) => {
  const clean = sanitizeSvg(v.svg);
  if (!clean) {
    ctx.addIssue({ code: 'custom', path: ['svg'], message: 'Provide a valid, static SVG graphic (no scripts, external images, or inline styles) with at least two shapes.' });
    return z.NEVER;
  }
  return {
    type: 'illustration',
    title: v.title,
    ...(v.description ? { description: v.description } : {}),
    svg: clean,
    ...(v.alt ? { alt: v.alt } : {}),
    ...(v.caption ? { caption: v.caption } : {}),
  };
});

const imageSchema = z.object({
  ...baseFields,
  type: z.literal('image'),
  fileId: z.string().trim().regex(SAFE_FILE_ID, 'Choose an uploaded image file.'),
  alt: optText(300),
  caption: optText(240),
  credit: optText(160),
});

const SCHEMA_BY_TYPE = {
  process: processSchema,
  cycle: cycleSchema,
  comparison: comparisonSchema,
  hierarchy: hierarchySchema,
  layers: layersSchema,
  concept_map: conceptMapSchema,
  timeline: timelineSchema,
  chart: chartSchema,
  illustration: illustrationSchema,
  image: imageSchema,
};

function stripUndefined(obj) {
  if (Array.isArray(obj)) return obj.map(stripUndefined);
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = stripUndefined(v);
  }
  return out;
}

/**
 * Strict validator for teacher-edited lesson visuals (returns 422 issues on malformed input).
 * Accepts `null`/`undefined` as well as legacy `{ title, description, steps }` without `type`.
 */
export const visualSchema = z.any().transform((raw, ctx) => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    ctx.addIssue({ code: 'custom', message: 'Visual guide must be an object or null.' });
    return z.NEVER;
  }
  const declared = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : 'process';
  const schema = SCHEMA_BY_TYPE[declared];
  if (!schema) {
    ctx.addIssue({ code: 'custom', path: ['type'], message: `Unsupported visual type “${raw.type}”.` });
    return z.NEVER;
  }
  const candidate = typeof raw.type === 'string' ? { ...raw, type: declared } : raw;
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) ctx.addIssue(issue);
    return z.NEVER;
  }
  return stripUndefined(parsed.data);
}).nullable().optional();

export const VISUAL_TYPE_ALIASES = {
  flow: 'process',
  flowchart: 'process',
  steps: 'process',
  sequence: 'process',
  pipeline: 'process',
  workflow: 'process',
  pathway: 'process',
  loop: 'cycle',
  circular: 'cycle',
  compare: 'comparison',
  contrast: 'comparison',
  table: 'comparison',
  matrix: 'comparison',
  tree: 'hierarchy',
  taxonomy: 'hierarchy',
  org_chart: 'hierarchy',
  'org-chart': 'hierarchy',
  stack: 'layers',
  pyramid: 'layers',
  tiers: 'layers',
  architecture: 'layers',
  'concept-map': 'concept_map',
  conceptmap: 'concept_map',
  mind_map: 'concept_map',
  'mind-map': 'concept_map',
  mindmap: 'concept_map',
  network: 'concept_map',
  chronology: 'timeline',
  milestones: 'timeline',
  history: 'timeline',
  bar_chart: 'chart',
  'bar-chart': 'chart',
  barchart: 'chart',
  bar: 'chart',
  graph: 'chart',
  svg: 'illustration',
  diagram: 'illustration',
  figure: 'illustration',
  drawing: 'illustration',
  sketch: 'illustration',
  custom: 'illustration',
};

function coerceAiVisual(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawType = typeof raw.type === 'string' ? raw.type.trim().toLowerCase().replace(/\s+/g, '_') : '';
  let declared = rawType ? (VISUAL_TYPE_ALIASES[rawType] ?? rawType) : '';
  if (!declared) {
    // Infer type when an external AI omits `type` on an otherwise valid visual object.
    if (typeof raw.svg === 'string') declared = 'illustration';
    else if (Array.isArray(raw.columns)) declared = 'comparison';
    else if (Array.isArray(raw.bars)) declared = 'chart';
    else if (Array.isArray(raw.events)) declared = 'timeline';
    else if (Array.isArray(raw.layers)) declared = 'layers';
    else if (raw.root && Array.isArray(raw.branches)) declared = 'hierarchy';
    else if (raw.center && Array.isArray(raw.nodes)) declared = 'concept_map';
    else if (Array.isArray(raw.items) && !Array.isArray(raw.steps)) declared = 'cycle';
    else declared = 'process';
  }
  const schema = SCHEMA_BY_TYPE[declared];
  if (!schema) return null;
  // Never let an external AI invent arbitrary fileId references on image visuals.
  if (declared === 'image') return null;

  const candidate = { ...raw, type: declared };
  if (declared === 'process' && Array.isArray(raw.steps) && raw.steps.some((s) => s && typeof s === 'object')) {
    const steps = [];
    const details = [];
    for (const s of raw.steps) {
      if (typeof s === 'string') {
        steps.push(s);
        details.push('');
      } else if (s && typeof s === 'object') {
        steps.push(String(s.label ?? s.title ?? s.step ?? s.name ?? ''));
        details.push(String(s.detail ?? s.description ?? s.note ?? ''));
      }
    }
    candidate.steps = steps;
    if (!Array.isArray(raw.details) && details.some(Boolean)) candidate.details = details;
  }
  if (declared === 'layers' && rawType === 'pyramid' && !raw.style) candidate.style = 'pyramid';
  if (declared === 'layers' && !candidate.style) candidate.style = 'stack';
  if (declared === 'concept_map' && typeof raw.center === 'string') candidate.center = { label: raw.center };
  if (declared === 'hierarchy' && typeof raw.root === 'string') candidate.root = { label: raw.root };
  if (declared === 'illustration' && !candidate.alt && typeof candidate.title === 'string') candidate.alt = candidate.title;
  if (declared === 'comparison' && Array.isArray(raw.columns)) {
    candidate.columns = raw.columns.map((c) => (c && typeof c === 'object' ? { ...c, heading: c.heading ?? c.title ?? c.label } : c));
  }
  if (declared === 'cycle' && Array.isArray(raw.items)) {
    candidate.items = raw.items.map((it) => (typeof it === 'string' ? { label: it } : (it && typeof it === 'object' ? { ...it, label: it.label ?? it.title ?? it.name, note: it.note ?? it.detail ?? it.description } : it)));
  }
  if (declared === 'timeline' && Array.isArray(raw.events)) {
    candidate.events = raw.events.map((ev) => (ev && typeof ev === 'object' ? { ...ev, label: ev.label ?? ev.date ?? ev.year ?? '', title: ev.title ?? ev.event ?? ev.label ?? '' } : ev));
  }
  if (declared === 'chart' && Array.isArray(raw.bars)) {
    candidate.bars = raw.bars.map((b) => (b && typeof b === 'object' ? { ...b, label: b.label ?? b.name ?? '', value: Number(b.value) } : b));
  }
  if (!rawType && declared === 'process') delete candidate.type;
  const parsed = schema.safeParse(candidate);
  return parsed.success ? stripUndefined(parsed.data) : null;
}

/**
 * Tolerant validator for AI-generated visuals: drops a single malformed visual as `null` instead
 * of failing an entire multi-lesson module generation, while still validating & sanitising cleanly.
 */
export const aiVisualSchema = z.any().optional().transform(coerceAiVisual).default(null);

/** Normalise any stored visual for export (PDF/DOCX) without throwing. */
export function normalizeVisual(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const declared = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : 'process';
  const schema = SCHEMA_BY_TYPE[declared];
  if (!schema) return null;
  const candidate = { ...raw, type: declared };
  if (declared === 'process' && Array.isArray(raw.steps)) {
    candidate.steps = raw.steps.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean).slice(0, 6);
  }
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) return null;
  return stripUndefined({ type: declared, ...parsed.data });
}

/** Shared prompt block instructing external LLMs (and copy-ready prompts) how to pick visuals. */
export const VISUAL_PROMPT_GUIDE = [
  'Visual guide ("visual"): include a graphic ONLY when a lesson genuinely benefits from a visual (typically 2–4 varied graphics in a 5-lesson module). Set "visual": null for summary, reflection, or prose-only lessons that do not need a graphic. NEVER repeat the same visual.type on consecutive lessons, and NEVER turn the lesson’s own section headings (e.g. Introduction → Core Concepts → Worked Examples) into a diagram.',
  'Choose the type that best matches the concept (never "image"—teachers upload images themselves):',
  '- "comparison" (contrasting 2–3 ideas): { "type": "comparison", "title": string, "description": string, "columns": [{ "heading": string, "badge"?: string, "points": [string] (2–4) }] (2–3) }',
  '- "cycle" (repeating loops/cycles like Krebs, SDLC, water cycle, fetch-decode-execute): { "type": "cycle", "title": string, "description": string, "center"?: string, "items": [{ "label": string, "note"?: string }] (3–6) }',
  '- "concept_map" (central idea & linked parts/factors): { "type": "concept_map", "title": string, "description": string, "center": { "label": string, "note"?: string }, "nodes": [{ "label": string, "relation"?: string, "note"?: string }] (3–6) }',
  '- "hierarchy" (taxonomies, trees, org/classification): { "type": "hierarchy", "title": string, "description": string, "root": { "label": string, "note"?: string }, "branches": [{ "label": string, "note"?: string, "children"?: [string] (0–3) }] (2–5) }',
  '- "layers" (stacks, OSI model, call stack, memory hierarchy, pyramid): { "type": "layers", "title": string, "description": string, "style": "stack" | "pyramid", "layers": [{ "label": string, "detail"?: string }] (3–6) }',
  '- "timeline" (chronology, eras, project milestones): { "type": "timeline", "title": string, "description": string, "events": [{ "label": string, "title": string, "detail"?: string }] (2–6) }',
  '- "chart" (quantitative comparison with real numbers): { "type": "chart", "title": string, "description": string, "unit"?: string, "bars": [{ "label": string, "value": number, "note"?: string }] (2–6) }',
  '- "process" (strictly sequential pipeline or execution trace): { "type": "process", "title": string, "description": string, "steps": [string] (2–5), "details"?: [string] }',
  '- "illustration" (bespoke textbook figure when shapes matter—geometry, circuit, coordinate graph, Venn diagram, CSS box model, anatomy, memory pointers, network topology): { "type": "illustration", "title": string, "description": string, "svg": "<svg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 640 360\'>...</svg>", "alt": string }. Use single quotes for SVG attributes inside the JSON string so escaping never breaks JSON. Keep SVG crisp, static, self-contained, and <= 8 KB using only basic shapes (<rect>, <circle>, <ellipse>, <line>, <polyline>, <polygon>, <path>, <text>, <tspan>, <g>, <defs>/<marker>/<linearGradient>) with NO <script>, <style>, <image>, <use>, <foreignObject>, external URLs, or inline style= attributes; use a light background (#ffffff/#f8fafc), dark readable labels (#1e293b, font-size 12–15, font-family=\'sans-serif\'), indigo (#4f46e5), emerald (#059669), and amber (#d97706) accents, and make sure labels never overlap.',
].join('\n');
