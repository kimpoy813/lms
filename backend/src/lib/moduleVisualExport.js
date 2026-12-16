// Renders all 10 lesson visual guide types for PDF (pdfkit) and Word (.docx) module exports.
import {
  AlignmentType,
  BorderStyle,
  ImageRun,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { Parser } from 'htmlparser2';
import { parseSvgViewBox } from './visuals.js';

// Minimal 1x1 white PNG fallback required by WordprocessingML when embedding native SVG images
// (Word 2019+/365, LibreOffice Writer 7+, and Google Docs render the crisp embedded SVG directly).
const SVG_FALLBACK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC',
  'base64',
);

const SERIES = [
  { accent: '4F46E5', soft: 'EEF0FF', border: 'C7D2FE', dark: '3730A3' },
  { accent: '059669', soft: 'ECFDF5', border: 'A7F3D0', dark: '065F46' },
  { accent: 'D97706', soft: 'FFFBEB', border: 'FDE68A', dark: '92400E' },
  { accent: '0284C7', soft: 'F0F9FF', border: 'BAE6FD', dark: '075985' },
  { accent: '7C3AED', soft: 'F5F3FF', border: 'DDD6FE', dark: '5B21B6' },
  { accent: 'E11D48', soft: 'FFF1F2', border: 'FECDD3', dark: '9F1239' },
];

const TYPE_EYEBROW = {
  process: 'VISUAL GUIDE · PROCESS',
  cycle: 'VISUAL GUIDE · CYCLE',
  comparison: 'VISUAL GUIDE · COMPARISON',
  hierarchy: 'VISUAL GUIDE · HIERARCHY',
  layers: 'VISUAL GUIDE · LAYERS',
  concept_map: 'VISUAL GUIDE · CONCEPT MAP',
  timeline: 'VISUAL GUIDE · TIMELINE',
  chart: 'VISUAL GUIDE · CHART',
  illustration: 'VISUAL GUIDE · ILLUSTRATION',
  image: 'FIGURE',
};

const NAMED_COLORS = {
  white: '#ffffff', black: '#000000', red: '#dc2626', green: '#16a34a', blue: '#2563eb',
  indigo: '#4f46e5', slate: '#64748b', gray: '#6b7280', grey: '#6b7280', amber: '#d97706',
  emerald: '#059669', teal: '#0d9488', sky: '#0284c7', cyan: '#0891b2', violet: '#7c3aed',
  purple: '#9333ea', rose: '#e11d48', pink: '#db2777', orange: '#ea580c', yellow: '#ca8a04',
  navy: '#1e3a8a', silver: '#cbd5e1', lightgray: '#e2e8f0', lightgrey: '#e2e8f0',
};

function parsePdfColor(raw) {
  const val = String(raw ?? '').trim().toLowerCase();
  if (!val || val === 'none' || val === 'transparent') return null;
  if (val.startsWith('url(')) return '#4f46e5';
  if (val === 'currentcolor') return '#161929';
  if (NAMED_COLORS[val]) return NAMED_COLORS[val];
  if (/^#[0-9a-f]{3}$/.test(val)) return `#${val[1]}${val[1]}${val[2]}${val[2]}${val[3]}${val[3]}`;
  if (/^#[0-9a-f]{6}$/.test(val)) return val;
  if (/^#[0-9a-f]{8}$/.test(val)) return val.slice(0, 7);
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(val);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function applySvgTransform(doc, transform) {
  if (!transform) return;
  for (const m of String(transform).matchAll(/(translate|scale|rotate)\(\s*([^)]+)\)/g)) {
    const fn = m[1];
    const nums = m[2].trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (fn === 'translate' && nums.length >= 1) doc.translate(nums[0], nums[1] ?? 0);
    else if (fn === 'scale' && nums.length >= 1) doc.scale(nums[0], nums[1] ?? nums[0]);
    else if (fn === 'rotate' && nums.length >= 1) {
      if (nums.length >= 3) doc.rotate(nums[0], { origin: [nums[1], nums[2]] });
      else doc.rotate(nums[0]);
    }
  }
}

function formatNumber(n) {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? n.toLocaleString('en-US') : Number(n.toFixed(2)).toLocaleString('en-US');
}

/** Draw a sanitised static SVG illustration into a PDFKit bounding box. */
function drawSvgInPdf(doc, svg, boxX, boxY, boxW, boxH, safePdf) {
  const vb = parseSvgViewBox(svg);
  const scale = Math.min(boxW / vb.width, boxH / vb.height);
  const drawW = vb.width * scale;
  const drawH = vb.height * scale;
  const offX = boxX + (boxW - drawW) / 2 - vb.x * scale;
  const offY = boxY + (boxH - drawH) / 2 - vb.y * scale;

  doc.save();
  doc.rect(boxX, boxY, boxW, boxH).clip();
  doc.translate(offX, offY).scale(scale);

  const stack = [{ fill: '#161929', stroke: null, strokeWidth: 1, opacity: 1, fontSize: 13, fontWeight: 'normal', textAnchor: 'start' }];
  let skipDepth = 0;
  let activeText = null;

  const paintShape = (state, attribs) => {
    const fill = attribs.fill !== undefined ? parsePdfColor(attribs.fill) : state.fill;
    const stroke = attribs.stroke !== undefined ? parsePdfColor(attribs.stroke) : state.stroke;
    const sw = attribs['stroke-width'] !== undefined ? Number.parseFloat(attribs['stroke-width']) : state.strokeWidth;
    const op = attribs.opacity !== undefined ? Number.parseFloat(attribs.opacity) : state.opacity;
    const fOp = attribs['fill-opacity'] !== undefined ? Number.parseFloat(attribs['fill-opacity']) : 1;
    const sOp = attribs['stroke-opacity'] !== undefined ? Number.parseFloat(attribs['stroke-opacity']) : 1;
    if (attribs['stroke-dasharray'] && attribs['stroke-dasharray'] !== 'none') {
      const parts = attribs['stroke-dasharray'].trim().split(/[\s,]+/).map(Number).filter((n) => n > 0);
      if (parts.length) doc.dash(parts[0], { space: parts[1] ?? parts[0] });
    }
    if (fill && stroke) {
      doc.lineWidth(Number.isFinite(sw) && sw > 0 ? sw : 1).fillOpacity(op * fOp).strokeOpacity(op * sOp).fillAndStroke(fill, stroke);
    } else if (fill) {
      doc.fillOpacity(op * fOp).fill(fill);
    } else if (stroke) {
      doc.lineWidth(Number.isFinite(sw) && sw > 0 ? sw : 1).strokeOpacity(op * sOp).stroke(stroke);
    }
  };

  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const tag = rawName.toLowerCase();
        if (skipDepth > 0 || ['defs', 'marker', 'clippath', 'lineargradient', 'radialgradient', 'title', 'desc'].includes(tag)) {
          skipDepth += 1;
          return;
        }
        const parent = stack[stack.length - 1];
        const next = {
          fill: attribs.fill !== undefined ? parsePdfColor(attribs.fill) : parent.fill,
          stroke: attribs.stroke !== undefined ? parsePdfColor(attribs.stroke) : parent.stroke,
          strokeWidth: attribs['stroke-width'] !== undefined ? Number.parseFloat(attribs['stroke-width']) || parent.strokeWidth : parent.strokeWidth,
          opacity: attribs.opacity !== undefined ? Math.max(0, Math.min(1, Number.parseFloat(attribs.opacity))) * parent.opacity : parent.opacity,
          fontSize: attribs['font-size'] !== undefined ? Number.parseFloat(attribs['font-size']) || parent.fontSize : parent.fontSize,
          fontWeight: attribs['font-weight'] ?? parent.fontWeight,
          textAnchor: attribs['text-anchor'] ?? parent.textAnchor,
        };
        stack.push(next);
        doc.save();
        applySvgTransform(doc, attribs.transform);

        try {
          if (tag === 'rect') {
            const x = Number.parseFloat(attribs.x) || 0;
            const y = Number.parseFloat(attribs.y) || 0;
            const w = Number.parseFloat(attribs.width) || 0;
            const h = Number.parseFloat(attribs.height) || 0;
            const r = Math.min(Number.parseFloat(attribs.rx) || Number.parseFloat(attribs.ry) || 0, w / 2, h / 2);
            if (w > 0 && h > 0) {
              if (r > 0) doc.roundedRect(x, y, w, h, r);
              else doc.rect(x, y, w, h);
              paintShape(parent, attribs);
            }
          } else if (tag === 'circle') {
            const cx = Number.parseFloat(attribs.cx) || 0;
            const cy = Number.parseFloat(attribs.cy) || 0;
            const r = Number.parseFloat(attribs.r) || 0;
            if (r > 0) {
              doc.circle(cx, cy, r);
              paintShape(parent, attribs);
            }
          } else if (tag === 'ellipse') {
            const cx = Number.parseFloat(attribs.cx) || 0;
            const cy = Number.parseFloat(attribs.cy) || 0;
            const rx = Number.parseFloat(attribs.rx) || 0;
            const ry = Number.parseFloat(attribs.ry) || 0;
            if (rx > 0 && ry > 0) {
              doc.ellipse(cx, cy, rx, ry);
              paintShape(parent, attribs);
            }
          } else if (tag === 'line') {
            const x1 = Number.parseFloat(attribs.x1) || 0;
            const y1 = Number.parseFloat(attribs.y1) || 0;
            const x2 = Number.parseFloat(attribs.x2) || 0;
            const y2 = Number.parseFloat(attribs.y2) || 0;
            doc.moveTo(x1, y1).lineTo(x2, y2);
            paintShape({ ...parent, fill: null }, attribs);
          } else if (tag === 'polygon' || tag === 'polyline') {
            const nums = String(attribs.points ?? '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
            if (nums.length >= 4) {
              doc.moveTo(nums[0], nums[1]);
              for (let i = 2; i + 1 < nums.length; i += 2) doc.lineTo(nums[i], nums[i + 1]);
              if (tag === 'polygon') doc.closePath();
              paintShape(tag === 'polyline' ? { ...parent, fill: null } : parent, attribs);
            }
          } else if (tag === 'path' && attribs.d) {
            doc.path(attribs.d);
            paintShape(parent, attribs);
          } else if (tag === 'text') {
            activeText = {
              x: Number.parseFloat(attribs.x) || 0,
              y: Number.parseFloat(attribs.y) || 0,
              state: next,
              chunks: [],
            };
          } else if (tag === 'tspan' && activeText) {
            if (attribs.x !== undefined || attribs.dy !== undefined) {
              if (activeText.chunks.length) activeText.chunks.push({ br: true, x: attribs.x !== undefined ? Number.parseFloat(attribs.x) : activeText.x, dy: Number.parseFloat(attribs.dy) || next.fontSize * 1.2 });
            }
          }
        } catch {
          /* ignore unsupported individual path command */
        }
      },
      ontext(text) {
        if (skipDepth > 0 || !activeText) return;
        const cleaned = text.replace(/\s+/g, ' ');
        if (cleaned) activeText.chunks.push({ text: cleaned });
      },
      onclosetag(rawName) {
        const tag = rawName.toLowerCase();
        if (skipDepth > 0) {
          skipDepth -= 1;
          return;
        }
        if (tag === 'text' && activeText) {
          const { state, chunks } = activeText;
          const bold = state.fontWeight === 'bold' || Number(state.fontWeight) >= 600;
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(Math.max(6, Math.min(48, state.fontSize)));
          doc.fillColor(state.fill || '#161929').fillOpacity(state.opacity);
          let curX = activeText.x;
          let curY = activeText.y;
          let lineBuf = '';
          const flushLine = () => {
            const s = safePdf(lineBuf.trim());
            lineBuf = '';
            if (!s) return;
            const tw = doc.widthOfString(s);
            const tx = state.textAnchor === 'middle' ? curX - tw / 2 : state.textAnchor === 'end' ? curX - tw : curX;
            doc.text(s, tx, curY - state.fontSize * 0.78, { lineBreak: false });
          };
          for (const ch of chunks) {
            if (ch.br) {
              flushLine();
              curX = Number.isFinite(ch.x) ? ch.x : curX;
              curY += ch.dy;
            } else {
              lineBuf += ch.text;
            }
          }
          flushLine();
          activeText = null;
        }
        doc.restore();
        stack.pop();
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(svg);
  parser.end();
  doc.restore();
}

/**
 * Draw any normalised visual guide card into the PDF document.
 */
export function drawVisualGuidePdf(visual, ctx) {
  const { doc, PALETTE, hex, safePdf, MARGIN_X, CONTENT_W, getY, setY, ensureSpace, images } = ctx;
  const type = visual.type || 'process';
  const padX = 14;
  const padY = 12;
  const innerW = CONTENT_W - padX * 2;
  const eyebrow = TYPE_EYEBROW[type] ?? 'VISUAL GUIDE';

  doc.font('Helvetica-Bold').fontSize(11);
  const titleH = doc.heightOfString(safePdf(visual.title), { width: innerW });
  doc.font('Helvetica').fontSize(9);
  const descH = visual.description ? doc.heightOfString(safePdf(visual.description), { width: innerW, lineGap: 1.5 }) + 3 : 0;
  const headerH = 12 + titleH + descH;

  const openCard = (bodyH) => {
    const totalH = padY * 2 + headerH + 14 + bodyH;
    ensureSpace(totalH + 8);
    const cardY = getY();
    doc.save();
    doc.roundedRect(MARGIN_X, cardY, CONTENT_W, totalH, 6).fill(hex(PALETTE.raised));
    doc.roundedRect(MARGIN_X, cardY, CONTENT_W, totalH, 6).lineWidth(0.7).strokeColor(hex(PALETTE.lineStrong)).stroke();
    doc.font('Helvetica-Bold').fontSize(7.4).fillColor(hex(PALETTE.brand)).text(eyebrow, MARGIN_X + padX, cardY + padY, { characterSpacing: 0.6, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(11).fillColor(hex(PALETTE.ink)).text(safePdf(visual.title), MARGIN_X + padX, cardY + padY + 12, { width: innerW });
    if (visual.description) {
      doc.font('Helvetica').fontSize(9).fillColor(hex(PALETTE.soft)).text(safePdf(visual.description), MARGIN_X + padX, cardY + padY + 12 + titleH + 3, { width: innerW, lineGap: 1.5 });
    }
    doc.moveTo(MARGIN_X, cardY + padY + headerH + 6).lineTo(MARGIN_X + CONTENT_W, cardY + padY + headerH + 6).lineWidth(0.5).strokeColor(hex(PALETTE.line)).stroke();
    return { cardY, bodyY: cardY + padY + headerH + 14, totalH };
  };

  const closeCard = (cardY, totalH) => {
    doc.restore();
    setY(cardY + totalH + 12);
    doc.x = MARGIN_X;
  };

  const leftX = MARGIN_X + padX;

  if (type === 'image') {
    const src = `/api/files/${visual.fileId}/view`;
    const img = images.get(src);
    const captionText = [visual.caption || visual.alt, visual.credit ? `Source: ${visual.credit}` : ''].filter(Boolean).join(' · ');
    doc.font('Helvetica-Oblique').fontSize(8.2);
    const capH = captionText ? doc.heightOfString(safePdf(captionText), { width: innerW }) + 8 : 0;
    if (img) {
      const scale = Math.min(innerW / img.width, 250 / img.height, 1);
      const drawW = Math.max(40, img.width * scale);
      const drawH = Math.max(40, img.height * scale);
      const { cardY, bodyY, totalH } = openCard(drawH + 12 + capH);
      doc.roundedRect(leftX, bodyY, innerW, drawH + 12, 4).fill(hex(PALETTE.white)).strokeColor(hex(PALETTE.line)).lineWidth(0.5).stroke();
      doc.image(img.buffer, leftX + (innerW - drawW) / 2, bodyY + 6, { width: drawW, height: drawH });
      if (captionText) {
        doc.font('Helvetica-Oblique').fontSize(8.2).fillColor(hex(PALETTE.faint)).text(safePdf(captionText), leftX, bodyY + drawH + 16, { width: innerW, align: 'center' });
      }
      closeCard(cardY, totalH);
    } else {
      const { cardY, bodyY, totalH } = openCard(34 + capH);
      doc.roundedRect(leftX, bodyY, innerW, 28, 4).fill(hex(PALETTE.white)).strokeColor(hex(PALETTE.lineStrong)).lineWidth(0.6).stroke();
      doc.font('Helvetica').fontSize(8.5).fillColor(hex(PALETTE.soft)).text(safePdf(visual.alt || 'Figure image available in the online module'), leftX + 10, bodyY + 9, { width: innerW - 20, align: 'center' });
      if (captionText) doc.font('Helvetica-Oblique').fontSize(8.2).fillColor(hex(PALETTE.faint)).text(safePdf(captionText), leftX, bodyY + 34, { width: innerW, align: 'center' });
      closeCard(cardY, totalH);
    }
    return;
  }

  if (type === 'illustration') {
    const vb = parseSvgViewBox(visual.svg);
    const aspect = vb.height / vb.width;
    const canvasH = Math.max(120, Math.min(240, Math.round(innerW * aspect)));
    const captionText = visual.caption || visual.alt || '';
    doc.font('Helvetica-Oblique').fontSize(8.2);
    const capH = captionText ? doc.heightOfString(safePdf(captionText), { width: innerW }) + 8 : 0;
    const { cardY, bodyY, totalH } = openCard(canvasH + 12 + capH);
    doc.roundedRect(leftX, bodyY, innerW, canvasH + 12, 5).fill(hex(PALETTE.white));
    doc.roundedRect(leftX, bodyY, innerW, canvasH + 12, 5).lineWidth(0.6).strokeColor(hex(PALETTE.line)).stroke();
    drawSvgInPdf(doc, visual.svg, leftX + 6, bodyY + 6, innerW - 12, canvasH, safePdf);
    if (captionText) {
      doc.font('Helvetica-Oblique').fontSize(8.2).fillColor(hex(PALETTE.faint)).text(safePdf(captionText), leftX, bodyY + canvasH + 16, { width: innerW, align: 'center' });
    }
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'comparison') {
    const cols = visual.columns;
    const gap = 10;
    const colW = (innerW - gap * (cols.length - 1)) / cols.length;
    const colHeights = cols.map((col) => {
      doc.font('Helvetica-Bold').fontSize(9.5);
      const hh = doc.heightOfString(safePdf(col.heading), { width: colW - 16 }) + (col.badge ? 12 : 0) + 12;
      doc.font('Helvetica').fontSize(8.4);
      const ph = col.points.reduce((sum, p) => sum + doc.heightOfString(safePdf(`•  ${p}`), { width: colW - 18, lineGap: 1.4 }) + 5, 0);
      return hh + ph + 12;
    });
    const maxH = Math.max(76, ...colHeights);
    const { cardY, bodyY, totalH } = openCard(maxH);
    cols.forEach((col, i) => {
      const s = SERIES[i % SERIES.length];
      const cx = leftX + i * (colW + gap);
      doc.roundedRect(cx, bodyY, colW, maxH, 5).fill(hex(PALETTE.white));
      doc.roundedRect(cx, bodyY, colW, maxH, 5).lineWidth(0.8).strokeColor(hex(s.border)).stroke();
      doc.font('Helvetica-Bold').fontSize(9.5);
      const hTextH = doc.heightOfString(safePdf(col.heading), { width: colW - 16 });
      const headH = hTextH + (col.badge ? 12 : 0) + 12;
      doc.rect(cx + 0.5, bodyY + 0.5, colW - 1, headH).fill(hex(s.soft));
      doc.moveTo(cx, bodyY + headH).lineTo(cx + colW, bodyY + headH).lineWidth(0.8).strokeColor(hex(s.border)).stroke();
      let ty = bodyY + 6;
      if (col.badge) {
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor(hex(s.accent)).text(safePdf(col.badge.toUpperCase()), cx + 8, ty, { width: colW - 16, lineBreak: false });
        ty += 11;
      }
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(hex(s.dark)).text(safePdf(col.heading), cx + 8, ty, { width: colW - 16 });
      let py = bodyY + headH + 8;
      doc.font('Helvetica').fontSize(8.4).fillColor(hex(PALETTE.ink));
      for (const pt of col.points) {
        doc.text(safePdf(`•  ${pt}`), cx + 9, py, { width: colW - 18, lineGap: 1.4 });
        py = doc.y + 4;
      }
    });
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'layers') {
    const layers = visual.layers;
    const isPyramid = visual.style === 'pyramid';
    const gap = 5;
    const heights = layers.map((l, i) => {
      const ratio = isPyramid ? 0.52 + (0.48 * i) / Math.max(1, layers.length - 1) : 1;
      const bw = innerW * ratio;
      doc.font('Helvetica-Bold').fontSize(9.2);
      const lh = doc.heightOfString(safePdf(l.label), { width: bw - 44 });
      doc.font('Helvetica').fontSize(8.1);
      const dh = l.detail ? doc.heightOfString(safePdf(l.detail), { width: bw - 44, lineGap: 1.2 }) + 2 : 0;
      return Math.max(30, lh + dh + 12);
    });
    const bodyH = heights.reduce((a, b) => a + b, 0) + gap * (layers.length - 1);
    const { cardY, bodyY, totalH } = openCard(bodyH);
    let ly = bodyY;
    layers.forEach((l, i) => {
      const s = SERIES[i % SERIES.length];
      const ratio = isPyramid ? 0.52 + (0.48 * i) / Math.max(1, layers.length - 1) : 1;
      const bw = innerW * ratio;
      const bx = leftX + (innerW - bw) / 2;
      const bh = heights[i];
      doc.roundedRect(bx, ly, bw, bh, 5).fill(hex(s.soft));
      doc.roundedRect(bx, ly, bw, bh, 5).lineWidth(0.9).strokeColor(hex(s.border)).stroke();
      doc.circle(bx + 15, ly + bh / 2, 8.5).fill(hex(s.accent));
      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(hex(PALETTE.white)).text(String(i + 1), bx + 9, ly + bh / 2 - 3.6, { width: 12, align: 'center', lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9.2).fillColor(hex(s.dark)).text(safePdf(l.label), bx + 30, ly + 6, { width: bw - 40 });
      if (l.detail) {
        doc.font('Helvetica').fontSize(8.1).fillColor(hex(PALETTE.soft)).text(safePdf(l.detail), bx + 30, doc.y + 1, { width: bw - 40, lineGap: 1.2 });
      }
      ly += bh + gap;
    });
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'chart') {
    const bars = visual.bars;
    const maxVal = Math.max(...bars.map((b) => b.value), 1);
    const labelW = Math.min(155, innerW * 0.34);
    const valW = 58;
    const trackW = innerW - labelW - valW - 18;
    const rowH = 28;
    const bodyH = bars.length * rowH + 8;
    const { cardY, bodyY, totalH } = openCard(bodyH);
    const trackX = leftX + labelW + 10;
    // Gridlines
    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const gx = trackX + trackW * frac;
      doc.moveTo(gx, bodyY).lineTo(gx, bodyY + bars.length * rowH).lineWidth(0.4).strokeColor(hex(PALETTE.line)).stroke();
    }
    bars.forEach((b, i) => {
      const s = SERIES[i % SERIES.length];
      const ry = bodyY + i * rowH;
      doc.font('Helvetica-Bold').fontSize(8.6).fillColor(hex(PALETTE.ink)).text(safePdf(b.label), leftX, ry + 5, { width: labelW, lineBreak: false, ellipsis: true });
      if (b.note) doc.font('Helvetica').fontSize(7.2).fillColor(hex(PALETTE.faint)).text(safePdf(b.note), leftX, ry + 16, { width: labelW, lineBreak: false, ellipsis: true });
      doc.roundedRect(trackX, ry + 7, trackW, 13, 3).fill(hex(PALETTE.white));
      const fw = Math.max(3, (b.value / maxVal) * trackW);
      doc.roundedRect(trackX, ry + 7, fw, 13, 3).fill(hex(s.accent));
      const valLabel = `${formatNumber(b.value)}${visual.unit ? (visual.unit === '%' ? '%' : ` ${visual.unit}`) : ''}`;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(hex(s.dark)).text(safePdf(valLabel), trackX + trackW + 8, ry + 8.5, { width: valW, lineBreak: false });
    });
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'timeline') {
    const events = visual.events;
    const badgeW = 86;
    const spineX = leftX + badgeW + 14;
    const textX = spineX + 14;
    const textW = innerW - (textX - leftX);
    const heights = events.map((ev) => {
      doc.font('Helvetica-Bold').fontSize(9.4);
      const th = doc.heightOfString(safePdf(ev.title), { width: textW });
      doc.font('Helvetica').fontSize(8.3);
      const dh = ev.detail ? doc.heightOfString(safePdf(ev.detail), { width: textW, lineGap: 1.3 }) + 2 : 0;
      return Math.max(26, th + dh + 10);
    });
    const bodyH = heights.reduce((a, b) => a + b, 0);
    const { cardY, bodyY, totalH } = openCard(bodyH);
    doc.moveTo(spineX, bodyY + 10).lineTo(spineX, bodyY + bodyH - 12).lineWidth(1.5).strokeColor(hex(PALETTE.brandBorder)).stroke();
    let ey = bodyY;
    events.forEach((ev, i) => {
      const s = SERIES[i % SERIES.length];
      doc.roundedRect(leftX, ey + 2, badgeW, 16, 4).fill(hex(s.soft)).strokeColor(hex(s.border)).lineWidth(0.6).stroke();
      doc.font('Helvetica-Bold').fontSize(7.6).fillColor(hex(s.dark)).text(safePdf(ev.label), leftX + 4, ey + 6.5, { width: badgeW - 8, align: 'center', lineBreak: false, ellipsis: true });
      doc.circle(spineX, ey + 10, 4.5).fill(hex(s.accent));
      doc.font('Helvetica-Bold').fontSize(9.4).fillColor(hex(PALETTE.ink)).text(safePdf(ev.title), textX, ey + 2, { width: textW });
      if (ev.detail) doc.font('Helvetica').fontSize(8.3).fillColor(hex(PALETTE.soft)).text(safePdf(ev.detail), textX, doc.y + 1, { width: textW, lineGap: 1.3 });
      ey += heights[i];
    });
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'hierarchy') {
    const branches = visual.branches;
    const gap = 8;
    const cols = Math.min(branches.length, branches.length === 4 ? 2 : 3);
    const rows = [];
    for (let i = 0; i < branches.length; i += cols) rows.push(branches.slice(i, i + cols));
    const rootW = Math.min(250, innerW * 0.56);
    doc.font('Helvetica-Bold').fontSize(9.8);
    const rootH = doc.heightOfString(safePdf(visual.root.label), { width: rootW - 18 }) + (visual.root.note ? 16 : 0) + 14;
    const rowMeta = rows.map((row) => {
      const bw = (innerW - gap * (row.length - 1)) / row.length;
      const rh = Math.max(40, ...row.map((b) => {
        doc.font('Helvetica-Bold').fontSize(8.8);
        let h = doc.heightOfString(safePdf(b.label), { width: bw - 14 }) + 12;
        doc.font('Helvetica').fontSize(7.8);
        if (b.note) h += doc.heightOfString(safePdf(b.note), { width: bw - 14 }) + 4;
        for (const ch of b.children ?? []) h += doc.heightOfString(safePdf(`· ${ch}`), { width: bw - 16 }) + 2;
        return h + 4;
      }));
      return { bw, rh };
    });
    const bodyH = rootH + 20 + rowMeta.reduce((s, r) => s + r.rh, 0) + (rows.length - 1) * 10;
    const { cardY, bodyY, totalH } = openCard(bodyH);
    const rootX = leftX + (innerW - rootW) / 2;
    doc.roundedRect(rootX, bodyY, rootW, rootH, 5).fill(hex(PALETTE.brand));
    doc.font('Helvetica-Bold').fontSize(9.8).fillColor(hex(PALETTE.white)).text(safePdf(visual.root.label), rootX + 9, bodyY + 7, { width: rootW - 18, align: 'center' });
    if (visual.root.note) doc.font('Helvetica').fontSize(7.8).fillColor(hex(PALETTE.brandSoft)).text(safePdf(visual.root.note), rootX + 9, doc.y + 2, { width: rootW - 18, align: 'center' });
    const midY = bodyY + rootH + 10;
    const centerX = leftX + innerW / 2;
    doc.moveTo(centerX, bodyY + rootH).lineTo(centerX, midY).lineWidth(1.2).strokeColor(hex(PALETTE.brandBorder)).stroke();
    let ry = bodyY + rootH + 20;
    rows.forEach((row, rIdx) => {
      const { bw, rh } = rowMeta[rIdx];
      const totalRW = row.length * bw + (row.length - 1) * gap;
      const startX = leftX + (innerW - totalRW) / 2;
      if (rIdx === 0 && row.length > 1) {
        doc.moveTo(startX + bw / 2, midY).lineTo(startX + totalRW - bw / 2, midY).lineWidth(1.2).strokeColor(hex(PALETTE.brandBorder)).stroke();
      }
      row.forEach((b, cIdx) => {
        const s = SERIES[(rIdx * cols + cIdx) % SERIES.length];
        const bx = startX + cIdx * (bw + gap);
        if (rIdx === 0) doc.moveTo(bx + bw / 2, midY).lineTo(bx + bw / 2, ry).lineWidth(1.2).strokeColor(hex(PALETTE.brandBorder)).stroke();
        doc.roundedRect(bx, ry, bw, rh, 5).fill(hex(PALETTE.white)).strokeColor(hex(s.border)).lineWidth(0.8).stroke();
        doc.rect(bx + 0.5, ry + 0.5, bw - 1, 3.5).fill(hex(s.accent));
        doc.font('Helvetica-Bold').fontSize(8.8).fillColor(hex(s.dark)).text(safePdf(b.label), bx + 7, ry + 8, { width: bw - 14 });
        if (b.note) doc.font('Helvetica').fontSize(7.8).fillColor(hex(PALETTE.soft)).text(safePdf(b.note), bx + 7, doc.y + 2, { width: bw - 14 });
        for (const ch of b.children ?? []) {
          doc.font('Helvetica').fontSize(7.8).fillColor(hex(PALETTE.ink)).text(safePdf(`· ${ch}`), bx + 8, doc.y + 2, { width: bw - 16 });
        }
      });
      ry += rh + 10;
    });
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'concept_map') {
    const nodes = visual.nodes;
    const hubW = Math.min(130, innerW * 0.27);
    const sideW = (innerW - hubW - 36) / 2;
    const leftNodes = nodes.filter((_, i) => i % 2 === 0);
    const rightNodes = nodes.filter((_, i) => i % 2 === 1);
    const measureNode = (n) => {
      doc.font('Helvetica-Bold').fontSize(8.6);
      let h = doc.heightOfString(safePdf(n.label), { width: sideW - 14 }) + 12;
      if (n.relation) h += 10;
      doc.font('Helvetica').fontSize(7.7);
      if (n.note) h += doc.heightOfString(safePdf(n.note), { width: sideW - 14 }) + 3;
      return Math.max(34, h);
    };
    const lHeights = leftNodes.map(measureNode);
    const rHeights = rightNodes.map(measureNode);
    const gap = 8;
    const lTotal = lHeights.reduce((a, b) => a + b, 0) + Math.max(0, leftNodes.length - 1) * gap;
    const rTotal = rHeights.reduce((a, b) => a + b, 0) + Math.max(0, rightNodes.length - 1) * gap;
    const bodyH = Math.max(88, lTotal, rTotal);
    const { cardY, bodyY, totalH } = openCard(bodyH);
    const hubX = leftX + sideW + 18;
    doc.font('Helvetica-Bold').fontSize(9.8);
    const hubTextH = doc.heightOfString(safePdf(visual.center.label), { width: hubW - 16, align: 'center' });
    const hubH = Math.max(54, hubTextH + (visual.center.note ? 20 : 0) + 18);
    const hubY = bodyY + (bodyH - hubH) / 2;
    const hubCy = hubY + hubH / 2;

    const drawSide = (list, heights, sx, isLeft) => {
      const tot = heights.reduce((a, b) => a + b, 0) + Math.max(0, list.length - 1) * gap;
      let ny = bodyY + (bodyH - tot) / 2;
      list.forEach((n, idx) => {
        const s = SERIES[(isLeft ? idx * 2 : idx * 2 + 1) % SERIES.length];
        const nh = heights[idx];
        const nCy = ny + nh / 2;
        doc.moveTo(isLeft ? sx + sideW : hubX + hubW, isLeft ? nCy : hubCy)
          .lineTo(isLeft ? hubX : sx, isLeft ? hubCy : nCy)
          .lineWidth(1).strokeColor(hex(s.border)).stroke();
        doc.roundedRect(sx, ny, sideW, nh, 5).fill(hex(PALETTE.white)).strokeColor(hex(s.border)).lineWidth(0.8).stroke();
        let ty = ny + 6;
        if (n.relation) {
          doc.font('Helvetica-Bold').fontSize(6.8).fillColor(hex(s.accent)).text(safePdf(n.relation.toUpperCase()), sx + 7, ty, { width: sideW - 14, lineBreak: false });
          ty += 10;
        }
        doc.font('Helvetica-Bold').fontSize(8.6).fillColor(hex(s.dark)).text(safePdf(n.label), sx + 7, ty, { width: sideW - 14 });
        if (n.note) doc.font('Helvetica').fontSize(7.7).fillColor(hex(PALETTE.soft)).text(safePdf(n.note), sx + 7, doc.y + 1.5, { width: sideW - 14 });
        ny += nh + gap;
      });
    };
    drawSide(leftNodes, lHeights, leftX, true);
    drawSide(rightNodes, rHeights, hubX + hubW + 18, false);

    doc.roundedRect(hubX, hubY, hubW, hubH, 8).fill(hex(PALETTE.brand));
    doc.font('Helvetica-Bold').fontSize(9.8).fillColor(hex(PALETTE.white)).text(safePdf(visual.center.label), hubX + 8, hubY + (hubH - hubTextH) / 2 - (visual.center.note ? 6 : 0), { width: hubW - 16, align: 'center' });
    if (visual.center.note) doc.font('Helvetica').fontSize(7.5).fillColor(hex(PALETTE.brandSoft)).text(safePdf(visual.center.note), hubX + 8, doc.y + 2, { width: hubW - 16, align: 'center' });
    closeCard(cardY, totalH);
    return;
  }

  if (type === 'cycle') {
    const items = visual.items;
    const count = items.length;
    const bodyH = count >= 5 ? 218 : 196;
    const { cardY, bodyY, totalH } = openCard(bodyH);
    const cx = leftX + innerW / 2;
    const cy = bodyY + bodyH / 2;
    const rx = Math.min(165, innerW * 0.34);
    const ry = count >= 5 ? 74 : 64;
    const nodeW = count >= 5 ? 114 : 126;
    const nodeH = 44;

    doc.ellipse(cx, cy, rx, ry).dash(3, { space: 3 }).lineWidth(1.2).strokeColor(hex(PALETTE.brandBorder)).stroke();
    doc.undash();

    // Directional arrowheads along the orbit
    for (let i = 0; i < count; i += 1) {
      const midA = -Math.PI / 2 + ((i + 0.5) / count) * Math.PI * 2;
      const ax = cx + Math.cos(midA) * rx;
      const ay = cy + Math.sin(midA) * ry;
      const tx = -Math.sin(midA) * rx;
      const ty = Math.cos(midA) * ry;
      const len = Math.hypot(tx, ty) || 1;
      const ux = tx / len;
      const uy = ty / len;
      doc.moveTo(ax + ux * 4, ay + uy * 4)
        .lineTo(ax - ux * 3 - uy * 3, ay - uy * 3 + ux * 3)
        .lineTo(ax - ux * 3 + uy * 3, ay - uy * 3 - ux * 3)
        .fill(hex(PALETTE.brand));
    }

    if (visual.center) {
      doc.roundedRect(cx - 52, cy - 16, 104, 32, 16).fill(hex(PALETTE.brandSoft)).strokeColor(hex(PALETTE.brandBorder)).lineWidth(0.8).stroke();
      doc.font('Helvetica-Bold').fontSize(8.2).fillColor(hex(PALETTE.brandDark)).text(safePdf(visual.center), cx - 46, cy - 6, { width: 92, align: 'center', lineBreak: false, ellipsis: true });
    }

    items.forEach((item, i) => {
      const s = SERIES[i % SERIES.length];
      const a = -Math.PI / 2 + (i / count) * Math.PI * 2;
      const nx = cx + Math.cos(a) * rx - nodeW / 2;
      const ny = cy + Math.sin(a) * ry - nodeH / 2;
      doc.roundedRect(nx, ny, nodeW, nodeH, 5).fill(hex(PALETTE.white)).strokeColor(hex(s.border)).lineWidth(0.9).stroke();
      doc.circle(nx + 12, ny + 12, 7.5).fill(hex(s.accent));
      doc.font('Helvetica-Bold').fontSize(7.4).fillColor(hex(PALETTE.white)).text(String(i + 1), nx + 6, ny + 8.6, { width: 12, align: 'center', lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(8.2).fillColor(hex(PALETTE.ink)).text(safePdf(item.label), nx + 23, ny + 7, { width: nodeW - 28, height: 18, ellipsis: true });
      if (item.note) doc.font('Helvetica').fontSize(7).fillColor(hex(PALETTE.soft)).text(safePdf(item.note), nx + 7, ny + 25, { width: nodeW - 14, height: 15, ellipsis: true });
    });
    closeCard(cardY, totalH);
    return;
  }

  // Default: `process` stepped pipeline
  const steps = visual.steps ?? [];
  const details = visual.details ?? [];
  const maxStepLen = steps.reduce((mx, s) => Math.max(mx, s.length), 0);
  const rowsOfSteps = steps.length <= 3
    ? [steps.map((s, i) => ({ text: s, detail: details[i], idx: i + 1 }))]
    : steps.length === 4 && maxStepLen <= 34 && !details.some(Boolean)
      ? [steps.map((s, i) => ({ text: s, detail: details[i], idx: i + 1 }))]
      : steps.length === 4
        ? [steps.slice(0, 2).map((s, i) => ({ text: s, detail: details[i], idx: i + 1 })), steps.slice(2).map((s, i) => ({ text: s, detail: details[i + 2], idx: i + 3 }))]
        : [steps.slice(0, 3).map((s, i) => ({ text: s, detail: details[i], idx: i + 1 })), steps.slice(3).map((s, i) => ({ text: s, detail: details[i + 3], idx: i + 4 }))];

  const gap = 22;
  const cols = Math.max(...rowsOfSteps.map((r) => r.length));
  const boxW = (innerW - gap * (cols - 1)) / cols;
  const rowHeights = rowsOfSteps.map((row) => {
    const maxTextH = row.reduce((mx, item) => {
      doc.font('Helvetica-Bold').fontSize(8.8);
      let h = doc.heightOfString(safePdf(item.text), { width: boxW - 18, align: 'center', lineGap: 1.5 });
      if (item.detail) {
        doc.font('Helvetica').fontSize(7.6);
        h += doc.heightOfString(safePdf(item.detail), { width: boxW - 18, align: 'center', lineGap: 1.2 }) + 3;
      }
      return Math.max(mx, h);
    }, 0);
    return Math.max(52, Math.ceil(maxTextH + 32));
  });

  const diagramH = rowHeights.reduce((a, b) => a + b, 0) + (rowsOfSteps.length - 1) * 16;
  const { cardY, bodyY, totalH } = openCard(diagramH);
  let ry = bodyY;
  rowsOfSteps.forEach((row, rIdx) => {
    const rh = rowHeights[rIdx];
    const rowTotalW = row.length * boxW + (row.length - 1) * gap;
    const startX = leftX + (innerW - rowTotalW) / 2;
    row.forEach((item, cIdx) => {
      const bx = startX + cIdx * (boxW + gap);
      doc.roundedRect(bx, ry, boxW, rh, 5).fill(hex(PALETTE.white));
      doc.roundedRect(bx, ry, boxW, rh, 5).lineWidth(0.8).strokeColor(hex(PALETTE.brandBorder)).stroke();
      const cx = bx + boxW / 2;
      const cy = ry + 13;
      doc.circle(cx, cy, 8).fill(hex(PALETTE.brandSoft));
      doc.font('Helvetica-Bold').fontSize(8).fillColor(hex(PALETTE.brand)).text(String(item.idx), cx - 6, cy - 3.6, { width: 12, align: 'center', lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(8.8).fillColor(hex(PALETTE.ink)).text(safePdf(item.text), bx + 9, ry + 25, { width: boxW - 18, align: 'center', lineGap: 1.5 });
      if (item.detail) {
        doc.font('Helvetica').fontSize(7.6).fillColor(hex(PALETTE.soft)).text(safePdf(item.detail), bx + 9, doc.y + 2, { width: boxW - 18, align: 'center', lineGap: 1.2 });
      }
      if (cIdx < row.length - 1) {
        const ax1 = bx + boxW + 3;
        const ax2 = bx + boxW + gap - 4;
        const ay = ry + rh / 2;
        doc.moveTo(ax1, ay).lineTo(ax2, ay).lineWidth(1.4).strokeColor(hex(PALETTE.brand)).stroke();
        doc.moveTo(ax2 - 4, ay - 3).lineTo(ax2, ay).lineTo(ax2 - 4, ay + 3).fill(hex(PALETTE.brand));
      }
    });
    ry += rh + 16;
  });
  closeCard(cardY, totalH);
}

const shade = (fill) => ({ type: ShadingType.CLEAR, color: 'auto', fill });
const border = (color, size = 4) => ({ style: BorderStyle.SINGLE, color, size });
const allBorders = (color, size = 4) => ({ top: border(color, size), bottom: border(color, size), left: border(color, size), right: border(color, size) });
const noBorders = () => ({ top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } });

/**
 * Render any normalised visual guide card as DOCX flow elements.
 */
export function renderVisualGuideDocx(visual, { PALETTE, CONTENT_W, images, renderCard }) {
  const type = visual.type || 'process';
  const innerW = CONTENT_W - 420;
  const body = [
    new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: TYPE_EYEBROW[type] ?? 'VISUAL GUIDE', font: 'Calibri', size: 15, bold: true, color: PALETTE.brand })] }),
    new Paragraph({ spacing: { after: visual.description ? 50 : 120 }, children: [new TextRun({ text: visual.title, font: 'Calibri', size: 22, bold: true, color: PALETTE.ink })] }),
  ];
  if (visual.description) {
    body.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: visual.description, font: 'Calibri', size: 18, color: PALETTE.soft })] }));
  }

  if (type === 'image') {
    const img = images.get(`/api/files/${visual.fileId}/view`);
    if (img) {
      const scale = Math.min(460 / img.width, 320 / img.height, 1);
      body.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 80 },
        children: [new ImageRun({ type: img.type, data: img.buffer, transformation: { width: Math.max(24, Math.round(img.width * scale)), height: Math.max(24, Math.round(img.height * scale)) }, altText: { title: visual.title, description: visual.alt || visual.title, name: visual.title } })],
      }));
    } else {
      body.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: visual.alt || 'Figure image available in the online module', font: 'Calibri', size: 18, italics: true, color: PALETTE.soft })] }));
    }
    const caption = [visual.caption || (img ? visual.alt : ''), visual.credit ? `Source: ${visual.credit}` : ''].filter(Boolean).join(' · ');
    if (caption) body.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: caption, font: 'Calibri', size: 17, italics: true, color: PALETTE.faint })] }));
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'illustration') {
    const vb = parseSvgViewBox(visual.svg);
    const scale = Math.min(460 / vb.width, 300 / vb.height, 1);
    const width = Math.max(80, Math.round(vb.width * scale));
    const height = Math.max(48, Math.round(vb.height * scale));
    const svgBuf = Buffer.from(String(visual.svg ?? ''), 'utf8');
    body.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 70 },
      children: [new ImageRun({
        type: 'svg',
        data: svgBuf,
        fallback: { type: 'png', data: SVG_FALLBACK_PNG },
        transformation: { width, height },
        altText: { title: visual.title, description: visual.alt || visual.title, name: visual.title },
      })],
    }));
    const caption = visual.caption || visual.alt;
    if (caption) {
      body.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: caption, font: 'Calibri', size: 17, italics: true, color: PALETTE.faint })],
      }));
    }
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'comparison') {
    const cols = visual.columns;
    const colW = Math.floor(innerW / cols.length);
    body.push(new Table({
      width: { size: colW * cols.length, type: WidthType.DXA },
      columnWidths: cols.map(() => colW),
      layout: TableLayoutType.FIXED,
      borders: allBorders(PALETTE.lineStrong, 4),
      rows: [
        new TableRow({
          tableHeader: true,
          cantSplit: true,
          children: cols.map((col, i) => {
            const s = SERIES[i % SERIES.length];
            return new TableCell({
              width: { size: colW, type: WidthType.DXA },
              shading: shade(s.soft),
              borders: allBorders(s.border, 6),
              margins: { top: 90, bottom: 90, left: 110, right: 110 },
              children: [
                ...(col.badge ? [new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: col.badge.toUpperCase(), font: 'Calibri', size: 13, bold: true, color: s.accent })] })] : []),
                new Paragraph({ children: [new TextRun({ text: col.heading, font: 'Calibri', size: 20, bold: true, color: s.dark })] }),
              ],
            });
          }),
        }),
        new TableRow({
          cantSplit: true,
          children: cols.map((col, i) => {
            const s = SERIES[i % SERIES.length];
            return new TableCell({
              width: { size: colW, type: WidthType.DXA },
              shading: shade(PALETTE.white),
              borders: allBorders(s.border, 6),
              margins: { top: 90, bottom: 90, left: 110, right: 110 },
              children: col.points.map((pt) => new Paragraph({
                indent: { left: 200, hanging: 160 },
                spacing: { after: 45 },
                children: [new TextRun({ text: '•  ', font: 'Calibri', size: 18, bold: true, color: s.accent }), new TextRun({ text: pt, font: 'Calibri', size: 18, color: PALETTE.ink })],
              })),
            });
          }),
        }),
      ],
    }));
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'layers') {
    body.push(new Table({
      width: { size: innerW, type: WidthType.DXA },
      columnWidths: [520, innerW - 520],
      layout: TableLayoutType.FIXED,
      borders: noBorders(),
      rows: visual.layers.map((l, i) => {
        const s = SERIES[i % SERIES.length];
        return new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 520, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading: shade(s.accent),
              borders: allBorders(s.border, 6),
              margins: { top: 80, bottom: 80, left: 60, right: 60 },
              children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String(i + 1), font: 'Calibri', size: 18, bold: true, color: PALETTE.white })] })],
            }),
            new TableCell({
              width: { size: innerW - 520, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading: shade(s.soft),
              borders: allBorders(s.border, 6),
              margins: { top: 80, bottom: 80, left: 130, right: 130 },
              children: [
                new Paragraph({ spacing: { after: l.detail ? 25 : 0 }, children: [new TextRun({ text: l.label, font: 'Calibri', size: 19, bold: true, color: s.dark })] }),
                ...(l.detail ? [new Paragraph({ children: [new TextRun({ text: l.detail, font: 'Calibri', size: 17, color: PALETTE.soft })] })] : []),
              ],
            }),
          ],
        });
      }),
    }));
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'chart') {
    const maxVal = Math.max(...visual.bars.map((b) => b.value), 1);
    const labelW = Math.floor(innerW * 0.34);
    const valW = 1150;
    const barW = innerW - labelW - valW;
    body.push(new Table({
      width: { size: innerW, type: WidthType.DXA },
      columnWidths: [labelW, barW, valW],
      layout: TableLayoutType.FIXED,
      borders: noBorders(),
      rows: visual.bars.map((b, i) => {
        const s = SERIES[i % SERIES.length];
        const filledW = Math.max(80, Math.round((b.value / maxVal) * (barW - 120)));
        const restW = Math.max(0, barW - 120 - filledW);
        const barCells = [new TableCell({ width: { size: filledW, type: WidthType.DXA }, shading: shade(s.accent), borders: noBorders(), children: [new Paragraph({ text: '', spacing: { before: 40, after: 40, line: 120 } })] })];
        if (restW > 0) barCells.push(new TableCell({ width: { size: restW, type: WidthType.DXA }, shading: shade(PALETTE.white), borders: noBorders(), children: [new Paragraph({ text: '', spacing: { before: 40, after: 40, line: 120 } })] }));
        const valLabel = `${formatNumber(b.value)}${visual.unit ? (visual.unit === '%' ? '%' : ` ${visual.unit}`) : ''}`;
        return new TableRow({
          cantSplit: true,
          children: [
            new TableCell({ width: { size: labelW, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, borders: noBorders(), margins: { top: 50, bottom: 50, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: b.label, font: 'Calibri', size: 18, bold: true, color: PALETTE.ink })] })] }),
            new TableCell({
              width: { size: barW, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              borders: noBorders(),
              margins: { top: 60, bottom: 60, left: 60, right: 60 },
              children: [new Table({ width: { size: filledW + restW, type: WidthType.DXA }, columnWidths: restW > 0 ? [filledW, restW] : [filledW], layout: TableLayoutType.FIXED, borders: allBorders(PALETTE.line, 2), rows: [new TableRow({ children: barCells })] })],
            }),
            new TableCell({ width: { size: valW, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, borders: noBorders(), margins: { top: 50, bottom: 50, left: 80 }, children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: valLabel, font: 'Calibri', size: 18, bold: true, color: s.dark })] })] }),
          ],
        });
      }),
    }));
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'timeline') {
    const badgeW = 1900;
    body.push(new Table({
      width: { size: innerW, type: WidthType.DXA },
      columnWidths: [badgeW, innerW - badgeW],
      layout: TableLayoutType.FIXED,
      borders: noBorders(),
      rows: visual.events.map((ev, i) => {
        const s = SERIES[i % SERIES.length];
        return new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: badgeW, type: WidthType.DXA },
              verticalAlign: VerticalAlign.TOP,
              shading: shade(s.soft),
              borders: { ...noBorders(), right: border(s.accent, 16) },
              margins: { top: 80, bottom: 80, left: 100, right: 120 },
              children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: ev.label, font: 'Calibri', size: 17, bold: true, color: s.dark })] })],
            }),
            new TableCell({
              width: { size: innerW - badgeW, type: WidthType.DXA },
              verticalAlign: VerticalAlign.TOP,
              shading: shade(PALETTE.white),
              borders: { ...noBorders(), bottom: border(PALETTE.line, 2) },
              margins: { top: 80, bottom: 80, left: 150, right: 100 },
              children: [
                new Paragraph({ spacing: { after: ev.detail ? 25 : 0 }, children: [new TextRun({ text: ev.title, font: 'Calibri', size: 19, bold: true, color: PALETTE.ink })] }),
                ...(ev.detail ? [new Paragraph({ children: [new TextRun({ text: ev.detail, font: 'Calibri', size: 17, color: PALETTE.soft })] })] : []),
              ],
            }),
          ],
        });
      }),
    }));
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'hierarchy' || type === 'concept_map') {
    const hub = type === 'hierarchy' ? visual.root : visual.center;
    const items = type === 'hierarchy'
      ? visual.branches.map((b) => ({ heading: b.label, badge: null, note: b.note, children: b.children ?? [] }))
      : visual.nodes.map((n) => ({ heading: n.label, badge: n.relation, note: n.note, children: [] }));
    body.push(...renderCard([
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: hub.note ? 25 : 0 }, children: [new TextRun({ text: hub.label, font: 'Calibri', size: 21, bold: true, color: PALETTE.white })] }),
      ...(hub.note ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: hub.note, font: 'Calibri', size: 17, color: PALETTE.brandSoft })] })] : []),
    ], { fill: PALETTE.brand, borderColor: PALETTE.brandDark, width: innerW, pad: 100, cantSplit: true, spaceAfter: 80 }));
    const cols = items.length === 2 || items.length === 4 ? 2 : Math.min(3, items.length);
    const colW = Math.floor(innerW / cols);
    const rows = [];
    for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
    rows.forEach((row, rIdx) => {
      body.push(new Table({
        width: { size: colW * row.length, type: WidthType.DXA },
        columnWidths: row.map(() => colW),
        layout: TableLayoutType.FIXED,
        alignment: AlignmentType.CENTER,
        borders: noBorders(),
        rows: [new TableRow({
          cantSplit: true,
          children: row.map((item, cIdx) => {
            const s = SERIES[(rIdx * cols + cIdx) % SERIES.length];
            return new TableCell({
              width: { size: colW, type: WidthType.DXA },
              shading: shade(PALETTE.white),
              borders: { ...allBorders(s.border, 6), top: border(s.accent, 14) },
              margins: { top: 80, bottom: 80, left: 100, right: 100 },
              children: [
                ...(item.badge ? [new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: item.badge.toUpperCase(), font: 'Calibri', size: 13, bold: true, color: s.accent })] })] : []),
                new Paragraph({ spacing: { after: item.note || item.children.length ? 30 : 0 }, children: [new TextRun({ text: item.heading, font: 'Calibri', size: 18, bold: true, color: s.dark })] }),
                ...(item.note ? [new Paragraph({ spacing: { after: item.children.length ? 30 : 0 }, children: [new TextRun({ text: item.note, font: 'Calibri', size: 16, color: PALETTE.soft })] })] : []),
                ...item.children.map((ch) => new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: `· ${ch}`, font: 'Calibri', size: 16, color: PALETTE.ink })] })),
              ],
            });
          }),
        })],
      }));
      if (rIdx < rows.length - 1) body.push(new Paragraph({ text: '', spacing: { before: 0, after: 70, line: 40 } }));
    });
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  if (type === 'cycle') {
    if (visual.center) {
      body.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 90 }, children: [new TextRun({ text: `  ↻  ${visual.center}  `, font: 'Calibri', size: 17, bold: true, color: PALETTE.brandDark, shading: shade(PALETTE.brandSoft) })] }));
    }
    const items = visual.items;
    body.push(new Table({
      width: { size: innerW, type: WidthType.DXA },
      columnWidths: [520, innerW - 520],
      layout: TableLayoutType.FIXED,
      borders: noBorders(),
      rows: items.map((item, i) => {
        const s = SERIES[i % SERIES.length];
        const nextIdx = (i + 1) % items.length + 1;
        return new TableRow({
          cantSplit: true,
          children: [
            new TableCell({ width: { size: 520, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, shading: shade(s.accent), borders: allBorders(s.border, 6), margins: { top: 70, bottom: 70 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String(i + 1), font: 'Calibri', size: 18, bold: true, color: PALETTE.white })] })] }),
            new TableCell({
              width: { size: innerW - 520, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading: shade(PALETTE.white),
              borders: allBorders(s.border, 6),
              margins: { top: 70, bottom: 70, left: 120, right: 120 },
              children: [
                new Paragraph({ spacing: { after: item.note ? 20 : 0 }, children: [new TextRun({ text: item.label, font: 'Calibri', size: 19, bold: true, color: PALETTE.ink }), new TextRun({ text: `   → stage ${nextIdx}`, font: 'Calibri', size: 15, italics: true, color: s.accent })] }),
                ...(item.note ? [new Paragraph({ children: [new TextRun({ text: item.note, font: 'Calibri', size: 17, color: PALETTE.soft })] })] : []),
              ],
            }),
          ],
        });
      }),
    }));
    return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
  }

  // Default: `process`
  const steps = visual.steps ?? [];
  const details = visual.details ?? [];
  const rowsOfSteps = steps.length <= 3
    ? [steps.map((s, i) => ({ text: s, detail: details[i], idx: i + 1 }))]
    : steps.length === 4
      ? [steps.slice(0, 2).map((s, i) => ({ text: s, detail: details[i], idx: i + 1 })), steps.slice(2).map((s, i) => ({ text: s, detail: details[i + 2], idx: i + 3 }))]
      : [steps.slice(0, 3).map((s, i) => ({ text: s, detail: details[i], idx: i + 1 })), steps.slice(3).map((s, i) => ({ text: s, detail: details[i + 3], idx: i + 4 }))];

  rowsOfSteps.forEach((row, rIdx) => {
    const arrowW = 360;
    const boxW = Math.floor((innerW - arrowW * (row.length - 1)) / row.length);
    const colWidths = [];
    const cells = [];
    row.forEach((item, cIdx) => {
      colWidths.push(boxW);
      cells.push(new TableCell({
        width: { size: boxW, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: shade(PALETTE.white),
        borders: allBorders(PALETTE.brandBorder, 6),
        margins: { top: 100, bottom: 100, left: 100, right: 100 },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 50 }, children: [new TextRun({ text: ` ${item.idx} `, font: 'Calibri', size: 16, bold: true, color: PALETTE.brand, shading: shade(PALETTE.brandSoft) })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: item.detail ? 30 : 0 }, children: [new TextRun({ text: item.text, font: 'Calibri', size: 18, bold: true, color: PALETTE.ink })] }),
          ...(item.detail ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: item.detail, font: 'Calibri', size: 16, color: PALETTE.soft })] })] : []),
        ],
      }));
      if (cIdx < row.length - 1) {
        colWidths.push(arrowW);
        cells.push(new TableCell({
          width: { size: arrowW, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          borders: noBorders(),
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '→', font: 'Calibri', size: 24, bold: true, color: PALETTE.brand })] })],
        }));
      }
    });
    body.push(new Table({
      width: { size: colWidths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      columnWidths: colWidths,
      layout: TableLayoutType.FIXED,
      alignment: AlignmentType.CENTER,
      borders: noBorders(),
      rows: [new TableRow({ cantSplit: true, children: cells })],
    }));
    if (rIdx < rowsOfSteps.length - 1) body.push(new Paragraph({ text: '', spacing: { before: 0, after: 100, line: 40 } }));
  });

  return renderCard(body, { fill: PALETTE.raised, borderColor: PALETTE.lineStrong, pad: 160, cantSplit: true, spaceAfter: 180 });
}
