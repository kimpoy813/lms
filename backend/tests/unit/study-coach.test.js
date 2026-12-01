import { describe, expect, it } from 'vitest';
import { generateStudyCoach } from '../../src/services/aiBuiltin.js';

describe('source-grounded module study material', () => {
  const contentHtml = '<p>HTTP is a stateless request-response protocol.</p><p>Routers forward packets between connected networks.</p>';
  it('creates recall questions whose accepted answers reconstruct the source', () => {
    const { questions } = generateStudyCoach({ mode: 'practice', contentHtml });
    expect(questions.length).toBeGreaterThan(0);
    for (const q of questions) {
      const answer = q.answerKey.blanks[0][0];
      expect(q.text).toContain('_____');
      expect(q.explanation.toLowerCase()).toContain(answer.toLowerCase());
      expect(contentHtml).toContain(q.explanation.replace('From the module: ', ''));
    }
  });
  it('does not invent flashcards or questions from the title alone', () => {
    expect(generateStudyCoach({ mode: 'flashcards', lessonTitle: 'Photosynthesis' }).cards).toEqual([]);
    expect(generateStudyCoach({ mode: 'practice', lessonTitle: 'Photosynthesis' }).questions).toEqual([]);
  });
  it('provides usable card fronts and backs from the supplied material', () => {
    const { cards } = generateStudyCoach({ mode: 'flashcards', contentHtml });
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) { expect(card.front.trim()).toBeTruthy(); expect(card.back.trim()).toBeTruthy(); }
  });
  it('admits when a question is not supported by the module', () => {
    const result = generateStudyCoach({ mode: 'explain', contentHtml, question: 'Explain chlorophyll pigments' });
    expect(result.answer).toContain('could not find');
    expect(result.keyPoints).toEqual([]);
  });
  it.each(['ul', 'ol'])('generates sequence flashcards from %s lists without throwing', (tag) => {
    const result = generateStudyCoach({ mode: 'flashcards', lessonTitle: 'Network troubleshooting',
      contentHtml: `<${tag}><li>Check the cable connection</li><li>Restart the network adapter</li><li>Verify the gateway address</li></${tag}>`,
    });
    const sequence = result.cards.find((card) => card.hint === 'Sequence');
    expect(sequence).toBeDefined();
    expect(sequence.back).toBe('1. Check the cable connection\n2. Restart the network adapter\n3. Verify the gateway address');
    expect(result.cards.every((card) => card.front && card.back)).toBe(true);
  });

});
