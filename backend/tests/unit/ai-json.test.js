import { describe, expect, it } from 'vitest';
import { extractJsonObject, inspectJsonBalance, repairJsonText } from '../../src/lib/aiJson.js';

describe('aiJson extraction and repair', () => {
  it('parses clean JSON objects without marking them repaired', () => {
    const res = extractJsonObject('{"title":"Algorithms","lessons":[{"title":"Intro"}]}');
    expect(res).toEqual({ ok: true, repaired: false, data: { title: 'Algorithms', lessons: [{ title: 'Intro' }] } });
  });

  it('strips UTF-8 BOM, reasoning <think> blocks, and surrounding prose with braces', () => {
    const raw = '\uFEFF<think>Let me plan {step 1} carefully.</think>\nHere is your module {as requested}:\n```json\n{"title":"Networks","lessons":[]}\n```\nHope this helps!';
    const res = extractJsonObject(raw);
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ title: 'Networks', lessons: [] });
  });

  it('prefers the largest json-tagged fence when multiple code fences appear', () => {
    const raw = [
      'Example snippet:\n```js\nconst x = { a: 1 };\n```',
      'Full module:\n```json\n{"title":"Databases","lessons":[{"title":"SQL"},{"title":"Joins"}]}\n```',
      'Small note:\n```json\n{"note":"ok"}\n```',
    ].join('\n\n');
    const res = extractJsonObject(raw);
    expect(res.ok).toBe(true);
    expect(res.data.title).toBe('Databases');
  });

  it('repairs literal newlines inside HTML strings, trailing commas, comments, and invalid LaTeX escapes', () => {
    const raw = `{
      // module header
      "title": "Calculus",
      "html": "<p>Line one
Line two</p><p>Formula: \\alpha + \\frac{1}{2}</p>",
      /* trailing comma below */
      "active": True,
      "empty": None,
      "items": [1, 2,],
    }`;
    const res = extractJsonObject(raw);
    expect(res.ok).toBe(true);
    expect(res.repaired).toBe(true);
    expect(res.data).toMatchObject({
      title: 'Calculus',
      active: true,
      empty: null,
      items: [1, 2],
    });
    expect(res.data.html).toContain('Line one\nLine two');
    expect(res.data.html).toContain('\\alpha');
  });

  it('repairs curly/smart double quotes used as JSON structural delimiters without corrupting inner prose', () => {
    const raw = '{\u201ctitle\u201d: \u201cTeacher’s Guide\u201d}';
    const res = extractJsonObject(raw);
    expect(res.ok).toBe(true);
    expect(res.data.title).toBe('Teacher’s Guide');
    expect(repairJsonText('{"a": 1,}')).toBe('{"a": 1}');
  });

  it('unwraps a single-element JSON array wrapping an object', () => {
    const res = extractJsonObject('[{"title":"Wrapped"}]');
    expect(res).toEqual({ ok: true, repaired: false, data: { title: 'Wrapped' } });
  });

  it('detects truncated (cut-off) JSON responses clearly', () => {
    const cut = '{"title":"Cut off","lessons":[{"title":"Ch 1","contentHtml":"<p>Hello';
    const res = extractJsonObject(cut);
    expect(res.ok).toBe(false);
    expect(res.truncated).toBe(true);
    expect(res.reason).toMatch(/cut off/i);
    expect(inspectJsonBalance(cut)).toMatchObject({ hasOpenBrace: true, unclosedString: true });
  });

  it('reports when no JSON object is present at all', () => {
    const res = extractJsonObject('Sorry, I cannot help with that request.');
    expect(res.ok).toBe(false);
    expect(res.truncated).toBe(false);
    expect(res.reason).toMatch(/No JSON object/i);
  });
});
