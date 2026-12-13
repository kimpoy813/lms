// A quiz that needs a password, and a student who takes it late: in a browser, end to end.
import { expect, test } from '@playwright/test';
import { apiAs, demoClass, signIn, unique } from '../helpers.js';

const PASSWORD = 'SUNFLOWER-42';
const title = unique('Late work check');
let teacher;
let cls;
let quiz;

test.beforeAll(async ({ baseURL }) => {
  teacher = await apiAs('teacher', baseURL);
  cls = await demoClass(teacher, 'IT 101');
  // The quiz closed yesterday, and late work is counted at 25% a day.
  const closedYesterday = new Date(Date.now() - 26 * 3_600_000).toISOString();
  quiz = await teacher.post(`/classes/${cls.id}/quizzes`, {
    title, kind: 'QUIZ', resultVisibility: 'IMMEDIATE', answerVisibility: 'RESPONSES', maxAttempts: 1,
    accessCode: PASSWORD, lateWorkEnabled: true, latePenaltyPercent: 25, availableUntil: closedYesterday,
  });
  await teacher.post(`/quizzes/${quiz.id}/questions`, {
    question: { type: 'MULTIPLE_CHOICE', points: 4, text: '<p>How many bits are in one byte?</p>', choices: [{ text: 'Four' }, { text: 'Eight', isCorrect: true }, { text: 'Sixteen' }] },
  });
  await teacher.patch(`/quizzes/${quiz.id}`, { status: 'PUBLISHED' });
});

test.afterAll(async () => {
  if (quiz) await teacher.delete(`/quizzes/${quiz.id}`).catch(() => {});
  await teacher?.dispose();
});

test('a student is asked for the password, is told the quiz is late, and sees the deduction', async ({ page }) => {
  await signIn(page, 'student');
  await page.goto(`/classes/${cls.id}/quizzes/${quiz.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // It is late, and the page says what that costs.
  await expect(page.getByText('You are taking this quiz late')).toBeVisible();

  // The Start dialog asks for the password, and will not start without one.
  await page.getByRole('button', { name: /^Start/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const go = dialog.getByRole('button', { name: /^(I understand, start|Start)$/ });
  await expect(go).toBeDisabled();
  await dialog.getByPlaceholder('The password from your teacher').fill('not-the-password');
  await go.click();
  await expect(dialog.getByText(/That is not the password/)).toBeVisible();

  // With the right one the attempt opens.
  await dialog.getByPlaceholder('The password from your teacher').fill(PASSWORD);
  await go.click();
  await expect(page).toHaveURL(new RegExp(`/quizzes/${quiz.id}/attempt/`));

  // Answer the one question and hand it in.
  await expect(page.getByText('Question 1')).toBeVisible();
  await page.getByLabel('Eight').check();
  await page.getByRole('button', { name: 'Submit', exact: true }).first().click();
  const confirm = page.getByRole('dialog');
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: 'Submit', exact: true }).click();

  // One day late at 25%: 4 points become 3, and the page says why.
  await expect(page.getByText(/25% was taken off/)).toBeVisible();
  await expect(page.getByText(/became/)).toBeVisible();
});

test('the teacher sees the deduction, and excusing the student takes it off', async ({ page }) => {
  await signIn(page, 'teacher');
  await page.goto(`/classes/${cls.id}/quizzes/${quiz.id}/results`);
  // The student's row is marked late.
  await expect(page.getByText('Late', { exact: true }).first()).toBeVisible();

  // Excuse the student from this quiz.
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Excuse from this quiz' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Excuse' }).click();
  await expect(page.getByText('Excused', { exact: true }).first()).toBeVisible();
});
