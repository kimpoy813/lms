// Lightweight client-side helpers for the "Use any external AI" copy-prompt and paste-back workflow.
// Final parsing, repair, and schema validation always happen on the server.

export async function copyToClipboard(text) {
  const value = String(text ?? '');
  if (!value) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for non-HTTPS or restricted contexts.
  }
  if (typeof document === 'undefined') return false;
  const el = document.createElement('textarea');
  el.value = value;
  el.setAttribute('readonly', '');
  el.style.position = 'fixed';
  el.style.opacity = '0';
  document.body.appendChild(el);
  el.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    el.remove();
  }
}

export async function readFromClipboard() {
  if (!navigator?.clipboard?.readText) return null;
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

export function downloadTextFile(filename, text) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([String(text ?? '')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatPromptSize(text) {
  const chars = String(text ?? '').length;
  const tokens = Math.max(1, Math.ceil(chars / 4));
  return `~${tokens.toLocaleString()} tokens (${chars.toLocaleString()} chars)`;
}

function quickBalance(text) {
  const start = text.indexOf('{');
  if (start === -1) return { hasBrace: false, braces: 0, brackets: 0, inString: false };
  let inString = false;
  let escaped = false;
  let braces = 0;
  let brackets = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') braces += 1;
    else if (ch === '}') braces -= 1;
    else if (ch === '[') brackets += 1;
    else if (ch === ']') brackets -= 1;
    if (braces === 0 && brackets === 0 && i > start) break;
  }
  return { hasBrace: true, braces, brackets, inString };
}

/**
 * Inspect pasted AI text before submitting so teachers get instant feedback (counts, fence notice,
 * or cut-off detection). Never blocks submission on minor repairable JSON issues — the server
 * performs full tolerant repair.
 *
 * @param {string} raw
 * @param {'module' | 'questions' | 'assignment' | 'visual'} kind
 * @returns {{ tone: 'idle' | 'ok' | 'info' | 'warn', label: string, detail?: string }}
 */
export function inspectPastedResponse(raw, kind) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { tone: 'idle', label: '' };

  const unfenced = trimmed
    .replace(/^```(?:[a-zA-Z0-9_-]*)\s*\r?\n?/, '')
    .replace(/\r?\n?```\s*$/, '')
    .trim();
  const hasFence = trimmed.includes('```');

  if (kind === 'visual' && /^<svg\b/i.test(unfenced)) {
    const closed = /<\/svg>\s*$/i.test(unfenced);
    return closed
      ? { tone: 'ok', label: 'SVG markup detected — will be sanitized and previewed on import.' }
      : { tone: 'warn', label: 'SVG looks cut off (missing closing </svg> tag).' };
  }

  let candidate = unfenced;
  const fencedMatch = /```(?:jsonc?|)\s*\r?\n([\s\S]*?)```/i.exec(trimmed);
  if (fencedMatch) candidate = fencedMatch[1].trim();
  else if (!candidate.startsWith('{') && candidate.includes('{') && candidate.includes('}')) {
    candidate = candidate.slice(candidate.indexOf('{'), candidate.lastIndexOf('}') + 1);
  }

  try {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { tone: 'warn', label: 'Expected a JSON object starting with { and ending with }.' };
    }
    const extraNote = hasFence || candidate !== trimmed ? ' (extra text/code fence will be stripped automatically)' : '';
    if (kind === 'module') {
      const root = (!Array.isArray(parsed.lessons) && !Array.isArray(parsed.chapters) && (parsed.module || parsed.data)) || parsed;
      const lessons = Array.isArray(root.lessons ?? root.chapters ?? root.sections) ? (root.lessons ?? root.chapters ?? root.sections) : [];
      if (lessons.length === 0) {
        return { tone: 'warn', label: 'Valid JSON, but no lessons array was found.' };
      }
      const visuals = lessons.filter((l) => l && typeof l === 'object' && l.visual).length;
      const questions = Array.isArray(root.assessment ?? root.questions) ? (root.assessment ?? root.questions).length : 0;
      const parts = [
        `${lessons.length} ${lessons.length === 1 ? 'chapter' : 'chapters'}`,
        visuals > 0 ? `${visuals} ${visuals === 1 ? 'graphic' : 'graphics'}` : null,
        questions > 0 ? `${questions} ${questions === 1 ? 'question' : 'questions'}` : null,
      ].filter(Boolean).join(' · ');
      const title = typeof root.title === 'string' && root.title.trim() ? `“${root.title.trim().slice(0, 60)}” · ` : '';
      return { tone: 'ok', label: `Ready: ${title}${parts}${extraNote}` };
    }
    if (kind === 'questions') {
      const list = Array.isArray(parsed.questions) ? parsed.questions : (Array.isArray(parsed.items) ? parsed.items : null);
      if (!list) return { tone: 'warn', label: 'Valid JSON, but missing a "questions" array.' };
      return { tone: 'ok', label: `Ready: ${list.length} ${list.length === 1 ? 'question' : 'questions'} detected${extraNote}` };
    }
    if (kind === 'assignment') {
      const root = (!parsed.title && parsed.assignment) || parsed;
      const hasTitle = typeof root.title === 'string' && root.title.trim().length > 0;
      const hasBody = typeof (root.instructionsHtml ?? root.instructions ?? root.description) === 'string'
        && String(root.instructionsHtml ?? root.instructions ?? root.description).trim().length > 0;
      if (!hasTitle || !hasBody) {
        return { tone: 'warn', label: 'Valid JSON, but missing title or instructionsHtml.' };
      }
      const hasRubric = Boolean(root.rubric && Array.isArray(root.rubric.criteria) && root.rubric.criteria.length > 0);
      return { tone: 'ok', label: `Ready: “${root.title.trim().slice(0, 60)}”${hasRubric ? ' (with rubric)' : ''}${extraNote}` };
    }
    if (kind === 'visual') {
      const v = Object.hasOwn(parsed, 'visual') ? parsed.visual : parsed;
      if (!v || typeof v !== 'object') return { tone: 'warn', label: 'JSON has no graphic object.' };
      const type = String(v.type ?? 'process').replace('_', ' ');
      return { tone: 'ok', label: `Ready: ${type} graphic${extraNote}` };
    }
    return { tone: 'ok', label: 'Valid JSON object.' };
  } catch {
    const bal = quickBalance(candidate);
    if (!bal.hasBrace) {
      return { tone: 'warn', label: 'No JSON object found yet — paste the full reply starting with {.' };
    }
    if (bal.inString || bal.braces > 0 || bal.brackets > 0) {
      return { tone: 'warn', label: 'Looks cut off before the closing } — check that you copied the full reply or ask the AI to continue.' };
    }
    return { tone: 'info', label: 'Formatting looks slightly non-standard — auto-repair will run when you import.' };
  }
}

export function extractErrorIssues(err) {
  if (Array.isArray(err?.details?.issues) && err.details.issues.length > 0) return err.details.issues;
  if (Array.isArray(err?.issues) && err.issues.length > 0) return err.issues;
  return [];
}
