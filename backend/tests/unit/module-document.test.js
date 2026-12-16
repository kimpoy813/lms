import { unzipSync, strFromU8 } from 'fflate';
import { extractText } from 'unpdf';
import { describe, expect, it, vi } from 'vitest';
import {
  DOCX_MIME,
  PDF_MIME,
  buildModuleDocx,
  buildModuleExport,
  buildModulePdf,
  moduleFromAiDraft,
  moduleFromLearningModule,
  normalizeModuleDoc,
  parseRichHtml,
} from '../../src/lib/moduleDocument.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const sampleModule = () => normalizeModuleDoc({
  title: 'Module 3: Algorithms & Problem Solving',
  overview: 'A structured guide to designing clear, testable algorithms in everyday Philippine contexts.',
  institution: 'Ilocos Sur Polytechnic State College',
  courseCode: 'CS 101',
  courseTitle: 'Introduction to Computing',
  section: 'BSCS 1A',
  term: '1st Semester · 2026-2027',
  instructor: 'Prof. Elena Mendoza',
  status: 'DRAFT',
  source: 'AI_GENERATED',
  objectives: [
    'Define an algorithm and describe its essential properties.',
    'Trace step-by-step control flow using flowcharts and pseudocode.',
  ],
  disclaimer: 'AI-assisted draft. Review and verify the content before distributing it to students.',
  chapters: [
    {
      title: 'What Makes a Good Algorithm',
      kind: 'LESSON',
      estimatedMinutes: 25,
      status: 'DRAFT',
      objectives: ['Distinguish finite, unambiguous steps from vague directions.'],
      contentHtml: `
        <h2>Core Properties</h2>
        <p>Every reliable algorithm uses <strong>precise inputs</strong>, <em>clear steps</em>, <code>O(n)</code>-aware thinking, and <mark>finite termination</mark>. Budget example: ₱1,500 for mañana’s workshop—see <a href="https://example.org/algo">reference guide</a>.</p>
        <blockquote><p><strong>Remember:</strong> If two readers interpret a step differently, it is not yet an algorithm.</p></blockquote>
        <ul>
          <li>Input: zero or more values</li>
          <li>Output: at least one result
            <ol start="2">
              <li>Verified against normal cases</li>
              <li>Checked on edge cases</li>
            </ol>
          </li>
        </ul>
        <pre><code class="language-python">def total_cost(prices):
    return sum(prices)
</code></pre>
        <table>
          <thead><tr><th>Property</th><th>Meaning</th></tr></thead>
          <tbody>
            <tr><td>Finiteness</td><td>Stops after a bounded number of steps</td></tr>
            <tr><td>Definiteness</td><td>Each instruction has one exact meaning</td></tr>
          </tbody>
        </table>
        <figure><img src="/api/files/cfile_img_0001/view" alt="Algorithm diagram"><figcaption>Figure 1: Sample embedded figure</figcaption></figure>
        <img src="https://evil.example/tracker.png" alt="External chart">
        <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>
        <hr>
        <script>alert('xss')</script>
      `,
      visual: {
        title: 'Four-Step Problem Flow',
        description: 'Move from a real-world prompt to a verified solution.',
        steps: ['Understand input', 'Design steps', 'Trace examples', 'Verify output', 'Refine edge cases'],
      },
      selfCheck: {
        prompt: 'Which property ensures an algorithm eventually finishes?',
        options: ['Ambiguity', 'Finiteness', 'Recursion', 'Randomness'],
        correctIndex: 1,
        explanation: 'Finiteness guarantees the procedure halts after a limited number of steps.',
      },
      resources: [
        { title: 'Worksheet Starter', type: 'FILE', originalName: 'starter.pdf' },
        { title: 'Online Visualizer', type: 'LINK', url: 'https://example.org/viz' },
      ],
    },
    {
      title: 'Hands-On Tracing Lab',
      kind: 'ACTIVITY',
      estimatedMinutes: 30,
      status: 'PUBLISHED',
      objectives: [],
      contentHtml: '<p>Trace the billing routine for 3 sample baskets.</p>',
      visual: null,
      selfCheck: null,
      resources: [],
    },
  ],
  resources: [{ title: 'Course Syllabus', type: 'LINK', url: 'https://example.org/syllabus' }],
  activities: [
    { title: 'Pair Flowchart', instructions: 'Draw a flowchart for computing jeepney fare with student discount.' },
  ],
  assessment: [
    {
      type: 'MULTIPLE_CHOICE',
      text: 'What should every algorithm produce?',
      points: 2,
      choices: [{ text: 'At least one output', isCorrect: true }, { text: 'An infinite loop', isCorrect: false }],
      explanation: 'Algorithms transform inputs into at least one defined result.',
    },
    {
      type: 'SHORT_ANSWER',
      text: 'Name one way to express an algorithm before coding.',
      points: 1,
      accepted: ['pseudocode', 'flowchart'],
      explanation: 'Either pseudocode or a flowchart works well.',
    },
  ],
  references: ['Cormen, T. H. et al. Introduction to Algorithms (4th ed.).'],
});

describe('moduleDocument parser and renderers', () => {
  it('parses rich HTML into structured blocks and strips unsafe scripts', () => {
    const blocks = parseRichHtml(sampleModule().chapters[0].contentHtml);
    expect(blocks.some((b) => b.type === 'heading' && b.level === 2 && b.runs.map((r) => r.text).join('') === 'Core Properties')).toBe(true);
    expect(blocks.some((b) => b.type === 'callout')).toBe(true);
    expect(blocks.some((b) => b.type === 'code' && b.language === 'Python')).toBe(true);
    expect(blocks.some((b) => b.type === 'table' && b.rows.length === 3)).toBe(true);
    expect(blocks.some((b) => b.type === 'image' && b.src === '/api/files/cfile_img_0001/view' && b.alt === 'Algorithm diagram')).toBe(true);
    expect(blocks.some((b) => b.type === 'embed' && b.src.includes('youtube.com'))).toBe(true);
    expect(blocks.some((b) => b.type === 'rule')).toBe(true);
    expect(JSON.stringify(blocks)).not.toContain('alert(');
  });

  it('builds a valid styled multi-page PDF with TOC page numbers, local image embedding, and WinAnsi safety', async () => {
    const loadImage = vi.fn(async (id) => (id === 'cfile_img_0001' ? TINY_PNG : null));
    const { buffer, mime, ext } = await buildModuleExport(sampleModule(), 'pdf', { loadImage });
    expect(mime).toBe(PDF_MIME);
    expect(ext).toBe('pdf');
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // Only the local /api/files/:id/view image is queried (never the external URL).
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(loadImage).toHaveBeenCalledWith('cfile_img_0001');

    const { totalPages, text } = await extractText(new Uint8Array(buffer), { mergePages: false });
    expect(totalPages).toBeGreaterThanOrEqual(3);
    const full = text.join('\n');
    expect(full).toContain('Module 3: Algorithms & Problem Solving');
    expect(full).toContain('A structured guide to designing clear');
    expect(full).toContain('Ilocos Sur Polytechnic State College');
    expect(full).toContain('CS 101');
    expect(full).toContain('What Makes a Good Algorithm');
    expect(full).toContain('p. 2');
    expect(full).toContain('PHP 1,500');
    expect(full).toContain('mañana');
    expect(full).toContain('Four-Step Problem Flow');
    expect(full).toContain('QUICK CHECK');
    expect(full).toContain('Answer Key: B — Finiteness');
    expect(full).toContain('Finiteness');
    expect(full).toContain('Pair Flowchart');
    expect(full).toContain('INSTRUCTOR ANSWER KEY');
    expect(full).toContain('pseudocode / flowchart');
    expect(full).toContain('Cormen, T. H.');
    expect(full).toContain(`Page 1 of ${totalPages}`);
    expect(full).toContain(`Page ${totalPages} of ${totalPages}`);
  });

  it('builds a valid styled DOCX with headings, tables, embedded PNG, header, and footer page fields', async () => {
    const loadImage = vi.fn(async (id) => (id === 'cfile_img_0001' ? TINY_PNG : null));
    const { buffer, mime, ext } = await buildModuleExport(sampleModule(), 'docx', { loadImage });
    expect(mime).toBe(DOCX_MIME);
    expect(ext).toBe('docx');
    expect(buffer.subarray(0, 2).toString('latin1')).toBe('PK');

    const files = unzipSync(new Uint8Array(buffer));
    expect(Object.keys(files).some((k) => k.startsWith('word/media/'))).toBe(true);
    const docXml = strFromU8(files['word/document.xml']);
    expect(docXml).toContain('Module 3: Algorithms &amp; Problem Solving');
    expect(docXml).toContain('A structured guide to designing clear');
    expect(docXml).toContain('ILOCOS SUR POLYTECHNIC STATE COLLEGE');
    expect(docXml).toContain('Heading1');
    expect(docXml).toContain('What Makes a Good Algorithm');
    expect(docXml).toContain('₱1,500');
    expect(docXml).toContain('Four-Step Problem Flow');
    expect(docXml).toContain('QUICK CHECK');
    expect(docXml).toContain('Pair Flowchart');
    expect(docXml).toContain('INSTRUCTOR ANSWER KEY');
    expect(docXml).toContain('pseudocode / flowchart');
    expect(docXml).toContain('Cormen, T. H.');

    const footerXml = Object.entries(files).filter(([k]) => k.startsWith('word/footer')).map(([, v]) => strFromU8(v)).join('\n');
    expect(footerXml).toContain('PAGE');
    expect(footerXml).toContain('NUMPAGES');
  });

  it('handles brand-new empty module drafts without throwing and adapts learning/AI inputs', async () => {
    const fromLearning = moduleFromLearningModule({
      mod: { title: 'Empty Draft', status: 'DRAFT', objectives: [] },
      cls: { course: { code: 'IT 101', title: 'Computing' }, section: { name: '1A' }, semester: { name: '1st', academicYear: { name: '2026' } } },
      schoolName: 'Test College',
      instructorName: 'Jane Doe',
      lessons: [],
      resources: [],
    });
    const pdf = await buildModulePdf(fromLearning);
    const docx = await buildModuleDocx(fromLearning);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(docx.subarray(0, 2).toString('latin1')).toBe('PK');

    const fromAi = moduleFromAiDraft({
      content: { title: '', overview: 'Quick overview', lessons: [] },
      reviewStatus: 'PENDING_REVIEW',
      model: 'gpt-test',
      topic: 'Recursion',
    });
    expect(fromAi.title).toBe('Recursion');
    expect(fromAi.status).toBe('NONE');
    expect(fromAi.source).toBe('MANUAL');
    expect(fromAi.model).toBeUndefined();
  });

  it('produces PDF and Word exports with zero AI labels, model names, or tool watermarks', async () => {
    const aiMarker = /\b(ai|gpt|gemini|claude|llama|builtin|external-ai|ai-assisted|ai draft|authoring note|review before use|review and edit before administering|discenda|assessment \(draft\))\b/i;
    const fromAi = moduleFromAiDraft({
      content: {
        title: 'Foundations of Networking',
        overview: 'An introduction to packets, protocols, and layered network design.',
        objectives: ['Explain packet switching'],
        lessons: [{
          title: 'Layered Models',
          contentHtml: '<p>Networks separate concerns into distinct layers.</p>',
          selfCheck: { prompt: 'Which layer routes packets?', options: ['Physical', 'Network'], correctIndex: 1, explanation: 'The network layer handles routing.' },
        }],
        assessment: [{ type: 'TRUE_FALSE', text: 'TCP provides reliable delivery.', points: 1, answer: true }],
        references: ['Tanenbaum, A. Computer Networks.'],
      },
      reviewStatus: 'DRAFT',
      model: 'gpt-4o-mini',
      topic: 'Networking',
      schoolName: 'ISPSC',
      instructorName: 'Prof. Santos',
    });
    const fromApprovedClass = moduleFromLearningModule({
      mod: { title: 'Approved Networking Unit', status: 'PUBLISHED', source: 'AI', objectives: [] },
      cls: { course: { code: 'NET 101', title: 'Networking' }, section: { name: '2A' } },
      schoolName: 'ISPSC',
      instructorName: 'Prof. Santos',
      lessons: [{ title: 'Chapter One', contentHtml: '<p>Clean lesson body.</p>' }],
    });

    for (const doc of [fromAi, fromApprovedClass]) {
      const pdf = await buildModulePdf(doc);
      const pdfText = (await extractText(new Uint8Array(pdf))).text.join('\n');
      const pdfRaw = pdf.toString('latin1');
      expect(pdfText).not.toMatch(aiMarker);
      expect(pdfRaw).not.toMatch(/gpt-4o-mini|AI-assisted|AI draft|Authoring Note|Discenda/i);

      const docx = await buildModuleDocx(doc);
      const zip = unzipSync(new Uint8Array(docx));
      for (const [name, bytes] of Object.entries(zip)) {
        if (!name.endsWith('.xml')) continue;
        const xml = strFromU8(bytes);
        expect(xml, `${doc.title} :: ${name}`).not.toMatch(/gpt-4o-mini|AI-assisted|AI draft|Authoring Note|Review before use|Discenda|Assessment \(Draft\)/i);
      }
    }

    // Student copy omits quick-check answer keys and instructor answer key section.
    const studentPdf = await buildModulePdf({ ...fromAi, includeAnswers: false });
    const studentPdfText = (await extractText(new Uint8Array(studentPdf))).text.join('\n');
    expect(studentPdfText).not.toContain('Answer Key:');
    expect(studentPdfText).not.toContain('INSTRUCTOR ANSWER KEY');
    expect(studentPdfText).toContain('Assessment');

    const studentDocx = await buildModuleDocx({ ...fromAi, includeAnswers: false });
    const studentXml = strFromU8(unzipSync(new Uint8Array(studentDocx))['word/document.xml']);
    expect(studentXml).not.toContain('INSTRUCTOR ANSWER KEY');
  });

  it('renders all 10 visual guide types (including embedded visual images and SVG illustrations) in PDF and Word', async () => {
    const loadImage = vi.fn(async (fileId) => (fileId === 'cfile_visual_001' ? TINY_PNG : null));
    const visuals = [
      { type: 'process', title: 'Process graphic', steps: ['Collect', 'Transform', 'Verify'], details: ['Gather inputs', 'Run rule', 'Check result'] },
      { type: 'cycle', title: 'Water cycle graphic', center: 'Water', items: [{ label: 'Evaporation', note: 'Liquid to vapor' }, { label: 'Condensation' }, { label: 'Precipitation' }, { label: 'Collection' }] },
      { type: 'comparison', title: 'TCP vs UDP graphic', columns: [{ heading: 'TCP', badge: 'Reliable', points: ['Ordered delivery', 'Handshake'] }, { heading: 'UDP', badge: 'Fast', points: ['Low overhead', 'No handshake'] }] },
      { type: 'hierarchy', title: 'Data types tree', root: { label: 'Values' }, branches: [{ label: 'Numbers', children: ['int', 'float'] }, { label: 'Text', children: ['str'] }] },
      { type: 'layers', title: 'Memory pyramid', style: 'pyramid', layers: [{ label: 'Registers', detail: 'Fastest' }, { label: 'Cache', detail: 'Very fast' }, { label: 'RAM', detail: 'Main memory' }] },
      { type: 'concept_map', title: 'Photosynthesis map', center: { label: 'Photosynthesis' }, nodes: [{ label: 'Chlorophyll', relation: 'absorbs' }, { label: 'Sunlight' }, { label: 'Glucose', relation: 'produces' }] },
      { type: 'timeline', title: 'Web milestones', events: [{ label: '1991', title: 'First website' }, { label: '1996', title: 'CSS1', detail: 'Styling arrives' }] },
      { type: 'chart', title: 'ATP yield chart', unit: 'ATP', bars: [{ label: 'Glycolysis', value: 2 }, { label: 'Krebs cycle', value: 2 }, { label: 'ETC', value: 28 }] },
      {
        type: 'illustration',
        title: 'Right triangle sketch',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 140"><polygon points="30,110 200,110 30,30" fill="#eef2ff" stroke="#4f46e5" stroke-width="2"/><rect x="30" y="96" width="14" height="14" fill="none" stroke="#059669"/><text x="115" y="128" font-size="12">Base a</text><text x="125" y="65" font-size="12">Hypotenuse c</text></svg>',
        alt: 'Labeled right triangle with base a and hypotenuse c',
        caption: 'Pythagorean reference',
      },
      { type: 'image', title: 'Uploaded cell figure', fileId: 'cfile_visual_001', alt: 'Cell diagram', caption: 'Plant cell cross-section', credit: 'Lab atlas' },
    ];
    const docData = normalizeModuleDoc({
      title: 'Visual Showcase Module',
      chapters: visuals.map((visual, i) => ({ title: `Chapter ${i + 1}`, contentHtml: '<p>Body text.</p>', visual })),
    });

    const pdf = await buildModulePdf(docData, { loadImage });
    const docx = await buildModuleDocx(docData, { loadImage });
    expect(loadImage).toHaveBeenCalledWith('cfile_visual_001');

    const { text: pdfPages } = await extractText(new Uint8Array(pdf));
    const pdfText = pdfPages.join('\n');
    expect(pdfText).toContain('TCP vs UDP graphic');
    expect(pdfText).toContain('ATP yield chart');
    expect(pdfText).toContain('Right triangle sketch');
    expect(pdfText).toContain('Uploaded cell figure');

    const zip = unzipSync(new Uint8Array(docx));
    const xml = strFromU8(zip['word/document.xml']);
    expect(xml).toContain('TCP vs UDP graphic');
    expect(xml).toContain('Photosynthesis map');
    expect(xml).toContain('Pythagorean reference');
    expect(xml).toContain('Plant cell cross-section');
    expect(xml).not.toContain('open in Discenda');
    expect(Object.keys(zip).some((k) => k.startsWith('word/media/') && k.endsWith('.svg'))).toBe(true);
    expect(Object.keys(zip).some((k) => k.startsWith('word/media/') && k.endsWith('.png'))).toBe(true);
  });
});
