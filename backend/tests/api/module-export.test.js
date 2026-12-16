import { unzipSync, strFromU8 } from 'fflate';
import { extractText } from 'unpdf';
import { beforeAll, describe, expect, it } from 'vitest';
import { actor, anonymous, classroom, prepare, prisma, uid } from '../helpers/index.js';

beforeAll(prepare);

const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const getBin = (client, url) => client.agent.get(url).buffer(true).parse(binaryParser);
const postBin = (client, url, body) =>
  client.agent.post(url).set('x-csrf-token', client.csrf).send(body).buffer(true).parse(binaryParser);

const docxText = (buf) => strFromU8(unzipSync(new Uint8Array(buf))['word/document.xml']);

describe('module PDF and Word export endpoints', () => {
  it('exports saved draft modules (PDF and DOCX) for class managers and denies students or outsiders', async () => {
    const { teacher, cls, students } = await classroom(1);
    const outsider = await actor('TEACHER');

    const mod = (await teacher.post(`/api/classes/${cls.id}/modules`, {
      title: 'Week 2 — Data Structures',
      description: 'Arrays, stacks, and queues.',
      objectives: ['Compare stack and queue ordering'],
      status: 'DRAFT',
    })).body.data;

    await teacher.post(`/api/modules/${mod.id}/lessons`, {
      title: 'Stacks in Practice',
      contentHtml: '<p>A stack follows <strong>LIFO</strong> ordering.</p>',
      status: 'DRAFT',
      estimatedMinutes: 20,
    });

    const pdfRes = await getBin(teacher, `/api/modules/${mod.id}/export?format=pdf`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toMatch(/^application\/pdf/);
    expect(pdfRes.headers['content-disposition']).toMatch(/\.pdf"?$/);
    expect(pdfRes.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const pdfText = (await extractText(new Uint8Array(pdfRes.body))).text.join('\n');
    expect(pdfText).toContain('Week 2');
    expect(pdfText).toContain('Stacks in Practice');
    expect(pdfText).toContain('LIFO');

    const docxRes = await getBin(teacher, `/api/modules/${mod.id}/export?format=docx`);
    expect(docxRes.status).toBe(200);
    expect(docxRes.headers['content-type']).toContain('wordprocessingml.document');
    expect(docxRes.body.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(docxText(docxRes.body)).toContain('Stacks in Practice');

    expect((await students[0].get(`/api/modules/${mod.id}/export?format=pdf`)).status).toBe(403);
    expect((await outsider.get(`/api/modules/${mod.id}/export?format=pdf`)).status).toBe(404);
    expect((await anonymous().get(`/api/modules/${mod.id}/export?format=pdf`)).status).toBe(401);
  });

  it('exports unsaved module and lesson edits via POST without mutating stored rows', async () => {
    const { teacher, cls } = await classroom(0);
    const mod = (await teacher.post(`/api/classes/${cls.id}/modules`, { title: 'Original Module' })).body.data;
    const lesson = (await teacher.post(`/api/modules/${mod.id}/lessons`, { title: 'Original Lesson', contentHtml: '<p>Saved text</p>' })).body.data;

    // 1. Override module title + edit existing lesson in place.
    const edited = await postBin(teacher, `/api/modules/${mod.id}/export`, {
      format: 'docx',
      title: 'Unsaved Preview Title',
      draftLesson: {
        id: lesson.id,
        title: 'Edited Lesson Draft',
        contentHtml: '<p>Fresh unsaved explanation</p>',
      },
    });
    expect(edited.status).toBe(200);
    const xml = docxText(edited.body);
    expect(xml).toContain('Unsaved Preview Title');
    expect(xml).toContain('Edited Lesson Draft');
    expect(xml).toContain('Fresh unsaved explanation');
    expect(xml).not.toContain('Original Lesson');

    // 2. Append an unsaved new lesson.
    const added = await postBin(teacher, `/api/modules/${mod.id}/export`, {
      format: 'docx',
      draftLesson: { title: 'Brand New Unsaved Lesson', contentHtml: '<p>Chapter two draft</p>' },
    });
    expect(added.status).toBe(200);
    const addedXml = docxText(added.body);
    expect(addedXml).toContain('Original Lesson');
    expect(addedXml).toContain('Brand New Unsaved Lesson');

    // Verify DB was untouched.
    const freshMod = await prisma.learningModule.findUnique({ where: { id: mod.id } });
    const freshLesson = await prisma.lesson.findUnique({ where: { id: lesson.id } });
    expect(freshMod.title).toBe('Original Module');
    expect(freshLesson.title).toBe('Original Lesson');
    expect(await prisma.lesson.count({ where: { moduleId: mod.id } })).toBe(1);
  });

  it('exports a brand-new unsaved module directly from a class dialog', async () => {
    const { teacher, cls, students } = await classroom(1);

    const res = await postBin(teacher, `/api/classes/${cls.id}/modules/export`, {
      format: 'pdf',
      title: 'Before Save Module',
      description: 'Drafted before clicking create.',
      objectives: ['Understand the layout'],
      status: 'DRAFT',
    });
    expect(res.status).toBe(200);
    expect(res.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const text = (await extractText(new Uint8Array(res.body))).text.join('\n');
    expect(text).toContain('Before Save Module');
    expect(text).toContain('Understand the layout');

    expect((await students[0].post(`/api/classes/${cls.id}/modules/export`, { format: 'pdf', title: 'Nope' })).status).toBe(403);
    expect(await prisma.learningModule.count({ where: { classId: cls.id } })).toBe(0);
  });

  it('exports AI module drafts (saved via GET and unsaved edits via POST) only for the owning teacher', async () => {
    const { teacher, cls } = await classroom(0);
    const other = await actor('TEACHER');

    const reqRow = await prisma.aIGenerationRequest.create({
      data: {
        teacherId: teacher.user.id,
        classId: cls.id,
        requestType: 'MODULE',
        clientRequestId: uid('req'),
        topic: 'Recursion Basics',
        generationStatus: 'COMPLETED',
        modelIdentifier: 'test-model',
      },
    });
    const gen = await prisma.aIGeneratedModule.create({
      data: {
        generationRequestId: reqRow.id,
        modelIdentifier: 'test-model',
        reviewStatus: 'DRAFT',
        generatedContent: {
          title: 'Saved AI Recursion',
          overview: 'Introduction to recursive functions.',
          objectives: ['Identify the base case'],
          lessons: [{ title: 'Base Cases', contentHtml: '<p>Every recursion stops at a base case.</p>' }],
          activities: [],
          assessment: [],
          references: [],
        },
      },
    });

    const getRes = await getBin(teacher, `/api/ai/generated/${gen.id}/export?format=pdf`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const savedText = (await extractText(new Uint8Array(getRes.body))).text.join('\n');
    expect(savedText).toContain('Saved AI Recursion');
    expect(savedText).not.toMatch(/test-model|AI-assisted|AI draft|Review before use/i);

    const postRes = await postBin(teacher, `/api/ai/generated/${gen.id}/export`, {
      format: 'docx',
      includeAnswers: false,
      content: {
        title: 'Unsaved AI Revision',
        lessons: [{ title: 'Base Cases', contentHtml: '<p>Updated call stack note.</p>' }],
        assessment: [{ type: 'TRUE_FALSE', text: 'Recursion needs a base case.', points: 1, answer: true }],
      },
    });
    expect(postRes.status).toBe(200);
    const xml = docxText(postRes.body);
    expect(xml).toContain('Unsaved AI Revision');
    expect(xml).toContain('Updated call stack note.');
    expect(xml).not.toMatch(/test-model|AI-assisted|AI draft|INSTRUCTOR ANSWER KEY/i);

    const stillSaved = await prisma.aIGeneratedModule.findUnique({ where: { id: gen.id } });
    expect(stillSaved.generatedContent.title).toBe('Saved AI Recursion');

    expect((await other.get(`/api/ai/generated/${gen.id}/export?format=pdf`)).status).toBe(404);
  });
});
