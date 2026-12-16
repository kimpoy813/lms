import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  aiVisualSchema,
  extractSvgLabels,
  normalizeVisual,
  parseSvgViewBox,
  sanitizeSvg,
  visualSchema,
} from '../../src/lib/visuals.js';

const VALID_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">
  <rect x="10" y="10" width="120" height="60" rx="8" fill="#eef2ff" stroke="#4f46e5" stroke-width="2"/>
  <circle cx="240" cy="40" r="28" fill="#059669"/>
  <text x="70" y="45" text-anchor="middle" font-size="14" fill="#0f172a">Input</text>
  <text x="240" y="45" text-anchor="middle" font-size="14" fill="#ffffff">Output</text>
</svg>`;

describe('visual guide schemas & SVG sanitisation', () => {
  it('accepts legacy process payloads without forcing type and supports all 10 graphic types', () => {
    const legacy = { title: 'Flow', description: 'Desc', steps: ['One', 'Two', 'Three'] };
    expect(visualSchema.parse(legacy)).toEqual(legacy);
    expect(visualSchema.nullable().optional().parse(null)).toBeNull();
    expect(visualSchema.nullable().optional().parse(undefined)).toBeUndefined();

    const samples = [
      { type: 'process', title: 'P', steps: ['A', 'B'], details: ['first', 'second'] },
      { type: 'cycle', title: 'C', center: 'Loop', items: [{ label: '1' }, { label: '2' }, { label: '3' }] },
      { type: 'comparison', title: 'Cmp', columns: [{ heading: 'A', points: ['p1'] }, { heading: 'B', points: ['p2'] }] },
      { type: 'hierarchy', title: 'H', root: { label: 'Root' }, branches: [{ label: 'B1', children: ['c1'] }, { label: 'B2' }] },
      { type: 'layers', title: 'L', style: 'pyramid', layers: [{ label: 'Top' }, { label: 'Mid' }, { label: 'Base' }] },
      { type: 'concept_map', title: 'M', center: { label: 'Core' }, nodes: [{ label: 'N1', relation: 'uses' }, { label: 'N2' }, { label: 'N3' }] },
      { type: 'timeline', title: 'T', events: [{ label: '1991', title: 'Python 0.9' }, { label: '2008', title: 'Python 3' }] },
      { type: 'chart', title: 'Ch', unit: '%', bars: [{ label: 'X', value: 60 }, { label: 'Y', value: 40 }] },
      { type: 'illustration', title: 'Ill', svg: VALID_SVG, alt: 'Input and output boxes' },
      { type: 'image', title: 'Img', fileId: 'cfile_valid_1234', alt: 'Diagram photo' },
    ];
    for (const sample of samples) {
      expect(visualSchema.safeParse(sample).success, sample.type).toBe(true);
      expect(normalizeVisual(sample)).not.toBeNull();
    }
    expect(aiVisualSchema.parse({ type: 'image', title: 'Img', fileId: 'cfile_valid_1234' })).toBeNull();
    expect(aiVisualSchema.parse({ type: 'unknown', title: 'X' })).toBeNull();
    // Common external-AI aliases, object-shaped steps, and single-quoted SVG attributes normalize cleanly.
    expect(aiVisualSchema.parse({ type: 'bar_chart', title: 'Scores', bars: [{ name: 'A', value: '10' }, { name: 'B', value: 20 }] })).toMatchObject({ type: 'chart' });
    expect(aiVisualSchema.parse({ type: 'mind_map', title: 'Topic', center: 'Core', nodes: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }] })).toMatchObject({ type: 'concept_map', center: { label: 'Core' } });
    expect(aiVisualSchema.parse({ type: 'pyramid', title: 'Tiers', layers: [{ label: 'Top' }, { label: 'Mid' }, { label: 'Base' }] })).toMatchObject({ type: 'layers', style: 'pyramid' });
    expect(aiVisualSchema.parse({ type: 'flowchart', title: 'Steps', steps: [{ label: 'Read', detail: 'Load data' }, { label: 'Run', detail: 'Process' }] })).toMatchObject({ type: 'process', steps: ['Read', 'Run'], details: ['Load data', 'Process'] });
    expect(aiVisualSchema.parse({ type: 'svg', title: 'Sketch', svg: "<svg viewBox='0 0 100 60'><rect width='40' height='20'/><circle cx='70' cy='30' r='10'/></svg>" })).toMatchObject({ type: 'illustration', alt: 'Sketch' });
    expect(z.object({ visual: aiVisualSchema }).parse({})).toEqual({ visual: null });
    expect(z.object({ visual: aiVisualSchema }).parse({ visual: null })).toEqual({ visual: null });
    expect(z.object({ visual: visualSchema }).parse({})).toEqual({});
    expect(z.object({ visual: visualSchema }).parse({ visual: null })).toEqual({ visual: null });
    expect(visualSchema.safeParse({ type: 'chart', title: 'Zero', bars: [{ label: 'A', value: 0 }, { label: 'B', value: 0 }] }).success).toBe(false);
    expect(visualSchema.safeParse({ type: 'image', title: 'Bad id', fileId: '../etc/passwd' }).success).toBe(false);
  });

  it('strips dangerous SVG tags, event handlers, inline styles, and external references', () => {
    const dirty = `<svg viewBox="0 0 200 100" onload="alert(1)" style="background:url(https://evil.test/x)">
      <script>alert('xss')</script>
      <foreignObject width="50" height="50"><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
      <style>.a{fill:red}</style>
      <use href="https://evil.test/s.svg#x"/>
      <image href="https://evil.test/p.png" width="20" height="20"/>
      <a href="javascript:alert(2)"><rect x="1" y="1" width="10" height="10"/></a>
      <rect x="5" y="5" width="80" height="40" fill="url(https://evil.test/g)" stroke="#4f46e5" onclick="evil()"/>
      <circle cx="140" cy="25" r="20" fill="#059669"/>
      <text x="45" y="30">Safe label</text>
    </svg>`;
    const clean = sanitizeSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean).not.toMatch(/script|foreignObject|<style|<use|<image|onload|onclick|javascript:|evil\.test|style=/i);
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(extractSvgLabels(clean)).toContain('Safe label');
    expect(parseSvgViewBox(clean)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });

  it('normalises missing or zero viewBox safely and rejects too few primitives, non-SVG, or oversized markup', () => {
    expect(sanitizeSvg('<svg><rect x="0" y="0" width="10" height="10"/><circle cx="5" cy="5" r="2"/></svg>')).toContain('viewBox="0 0 640 360"');
    expect(sanitizeSvg('<svg viewBox="0 0 0 100"><rect x="0" y="0" width="10" height="10"/><circle cx="5" cy="5" r="2"/></svg>')).toContain('viewBox="0 0 640 360"');
    expect(sanitizeSvg('<div>not svg</div>')).toBeNull();
    expect(sanitizeSvg('<svg viewBox="0 0 100 100"><rect x="0" y="0" width="10" height="10"/></svg>')).toBeNull();
    expect(sanitizeSvg(`<svg viewBox="0 0 100 100">${'<rect x="1" y="1" width="1" height="1"/>'.repeat(900)}</svg>`)).toBeNull();
  });
});
