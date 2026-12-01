import { describe, expect, it } from 'vitest';
import { normalizeQuestion } from '../../src/lib/quizScoring.js';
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

  it('includes later chapters even when the first chapter fills an eight-card deck', () => {
    const chapters = [
      { title: 'Opening chapter', contentHtml: Array.from({ length: 12 }, (_, i) => `<p>Concept${i} refers to a unique introductory idea in the module.</p>`).join('') },
      { title: 'Final chapter', contentHtml: '<p>Routers forward packets between connected networks.</p>' },
      { title: 'Empty chapter', contentHtml: '' },
    ];
    const result = generateStudyCoach({ mode: 'flashcards', lessonTitle: 'Entire module', chapters });
    expect(result.lessonTitle).toBe('Entire module');
    expect(result.cards[0].hint).toBe('Opening chapter');
    expect(result.cards[1].hint).toBe('Final chapter');
    expect(result.cards[1].back).toContain('Routers');
    expect(result.cards.some((card) => card.hint === 'Empty chapter')).toBe(false);
  });

  it('writes question-first definition and recall cards with answers on the back', () => {
    const { cards } = generateStudyCoach({ mode: 'flashcards', contentHtml });
    expect(cards[0].front).toBe('What does “HTTP” mean?');
    expect(cards[0].back).toContain('stateless');
    expect(cards.every((card) => card.front.includes('?'))).toBe(true);
    const recall = cards.find((card) => card.front.includes('_____'));
    expect(recall).toBeDefined();
    const term = recall.back.split('\n')[0];
    expect(recall.front.toLowerCase()).not.toContain(term.toLowerCase());
  });
  it('summarizes every substantive chapter rather than only the opening text', () => {
    const result = generateStudyCoach({ mode: 'summary', lessonTitle: 'Networking', objectives: ['Connect networks'], chapters: [
      { title: 'HTTP', contentHtml: '<p>HTTP is a stateless request-response protocol.</p>' },
      { title: 'Routing', contentHtml: '<p>Routers forward packets between connected networks.</p>' },
    ] });
    expect(result.chapters.map((chapter) => chapter.title)).toEqual(['HTTP', 'Routing']);
    expect(result.chapters[1].takeaways.join(' ')).toContain('Routers');
    expect(result.objectives).toEqual(['Connect networks']);
  });

  it('keeps practice answer counts valid when a term appears several times', () => {
    const result = generateStudyCoach({ mode: 'practice', contentHtml: '<p>Routers connect networks and routers forward packets between those networks.</p>' });
    expect(result.questions.length).toBeGreaterThan(0);
    for (const question of result.questions) expect(normalizeQuestion(question).errors).toEqual([]);
  });

});
