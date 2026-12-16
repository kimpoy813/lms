import { describe, expect, it } from 'vitest';
import { formatPromptSize, inspectPastedResponse } from './externalAi.js';

describe('externalAi response inspector', () => {
  it('summarizes a valid module response including chapters, graphics, and questions', () => {
    const payload = JSON.stringify({
      title: 'Binary Numbers',
      lessons: [
        { title: 'Base 2', visual: { type: 'comparison', title: 'Bin vs Dec' } },
        { title: 'Summary', visual: null },
      ],
      assessment: [{ type: 'TRUE_FALSE', text: '10 is 2 in base 2' }],
    });
    const res = inspectPastedResponse(`Here you go:\n\`\`\`json\n${payload}\n\`\`\``, 'module');
    expect(res.tone).toBe('ok');
    expect(res.label).toContain('Binary Numbers');
    expect(res.label).toContain('2 chapters');
    expect(res.label).toContain('1 graphic');
    expect(res.label).toContain('1 question');
    expect(res.label).toContain('stripped automatically');
  });

  it('flags truncated JSON clearly without blocking non-standard repairable JSON', () => {
    expect(inspectPastedResponse('{"title":"Half","lessons":[{"title":"One"', 'module').tone).toBe('warn');
    expect(inspectPastedResponse('{"title":"Trailing",}', 'module').tone).toBe('info');
    expect(inspectPastedResponse('Just plain prose', 'questions').tone).toBe('warn');
  });

  it('recognizes raw SVG and graphic JSON for visual imports', () => {
    expect(inspectPastedResponse('<svg viewBox="0 0 100 100"><rect/><circle/></svg>', 'visual').tone).toBe('ok');
    expect(inspectPastedResponse('<svg viewBox="0 0 100 100"><rect/>', 'visual').tone).toBe('warn');
    expect(inspectPastedResponse('{"visual":{"type":"concept_map"}}', 'visual')).toMatchObject({ tone: 'ok' });
  });

  it('formats approximate token size', () => {
    expect(formatPromptSize('a'.repeat(400))).toContain('100 tokens');
  });
});
