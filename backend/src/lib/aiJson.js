// Tolerant JSON object extraction and repair for LLM outputs (both live provider replies and
// responses pasted back by teachers from ChatGPT, Claude, Gemini, Copilot, etc.).
//
// Real-world AI replies frequently wrap JSON in prose, multiple Markdown fences, or <think> tags,
// leave trailing commas, put literal newlines/tabs inside HTML string values, use invalid escapes
// (such as LaTeX \alpha or Windows paths), or use curly quotes around keys. Standard JSON.parse is
// always tried first; light, string-aware repairs run only when strict parsing fails.

const VALID_JSON_ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u']);
const HEX_4 = /^[0-9a-fA-F]{4}$/;
const STRUCTURAL_BEFORE_VALUE = /[{[,:]\s*$/;

/** Remove BOM, zero-width spaces, and reasoning blocks (e.g. <think>...</think>) around JSON. */
function stripEnvelope(raw) {
  let text = String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\u2060]/g, '')
    .trim();
  // Strip leading reasoning blocks emitted by reasoning models (DeepSeek, Qwen, etc.).
  text = text.replace(/^<(?:think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?<\/(?:think|thinking|reasoning|analysis)>\s*/gi, '').trim();
  return text;
}

/** Extract all fenced code blocks (preferring json-tagged blocks first, then larger blocks). */
function extractFencedBlocks(text) {
  const blocks = [];
  const re = /```([a-zA-Z0-9_-]*)\s*\r?\n([\s\S]*?)```/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    const body = match[2].trim();
    if (!body) continue;
    blocks.push({ isJson: lang === 'json' || lang === 'jsonc', body });
  }
  blocks.sort((a, b) => Number(b.isJson) - Number(a.isJson) || b.body.length - a.body.length);
  return blocks.map((b) => b.body);
}

/**
 * Find top-level balanced `{ ... }` substrings using a string-aware scan (so braces inside prose
 * like "{optional}" or inside JSON string values never break extraction).
 */
function findBalancedObjects(text) {
  const results = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      if (depth > 0) inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          results.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  // Prefer the largest object block (a module/quiz payload dwarfs any tiny inline snippet).
  results.sort((a, b) => b.length - a.length);
  return results;
}

/**
 * Measure delimiter balance starting at the first `{` to detect cut-off (truncated) responses.
 * Returns `{ unclosedBraces, unclosedBrackets, unclosedString, hasOpenBrace }`.
 */
export function inspectJsonBalance(raw) {
  const text = stripEnvelope(raw);
  const first = text.indexOf('{');
  if (first === -1) return { hasOpenBrace: false, unclosedBraces: 0, unclosedBrackets: 0, unclosedString: false };
  let inString = false;
  let escaped = false;
  let braces = 0;
  let brackets = 0;
  for (let i = first; i < text.length; i += 1) {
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
    if (braces === 0 && brackets === 0 && i > first) break;
  }
  return {
    hasOpenBrace: true,
    unclosedBraces: Math.max(0, braces),
    unclosedBrackets: Math.max(0, brackets),
    unclosedString: inString,
  };
}

/**
 * Repair common LLM JSON mistakes in a single string-aware pass:
 *  - smart/curly double quotes used as JSON structural delimiters
 *  - // line comments and /* block comments *\/ outside strings
 *  - literal unescaped newlines, tabs, carriage returns, and control characters inside strings
 *  - invalid backslash escapes inside strings (e.g. \alpha, \frac, C:\temp)
 *  - trailing commas before } or ]
 *  - bare JS/Python literals (undefined, None, True, False) in value position
 */
export function repairJsonText(input) {
  const out = [];
  let inString = false;
  let stringClose = '"';
  let i = 0;
  const n = input.length;

  const peekNextNonWs = (from) => {
    for (let j = from; j < n; j += 1) {
      if (!/\s/.test(input[j])) return input[j];
    }
    return '';
  };

  while (i < n) {
    const ch = input[i];
    if (inString) {
      if (ch === '\\') {
        const next = input[i + 1];
        if (next === undefined) {
          out.push('\\\\');
          i += 1;
          continue;
        }
        if (VALID_JSON_ESCAPES.has(next)) {
          if (next === 'u' && !HEX_4.test(input.slice(i + 2, i + 6))) {
            out.push('\\\\u');
            i += 2;
          } else {
            out.push('\\', next);
            i += 2;
          }
        } else {
          // Escape stray backslashes such as LaTeX \frac or Windows paths.
          out.push('\\\\', next);
          i += 2;
        }
        continue;
      }
      if (ch === stringClose || (stringClose === '\u201d' && ch === '"')) {
        inString = false;
        out.push('"');
        i += 1;
        continue;
      }
      if (ch === '\n') { out.push('\\n'); i += 1; continue; }
      if (ch === '\r') { out.push(input[i + 1] === '\n' ? '' : '\\r'); i += 1; continue; }
      if (ch === '\t') { out.push('\\t'); i += 1; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out.push(' ');
        i += 1;
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // Outside a string:
    if (ch === '"') {
      inString = true;
      stringClose = '"';
      out.push('"');
      i += 1;
      continue;
    }
    if (ch === '\u201c') {
      inString = true;
      stringClose = '\u201d';
      out.push('"');
      i += 1;
      continue;
    }
    // Single-line comment //
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < n && input[i] !== '\n') i += 1;
      continue;
    }
    // Block comment /* ... */
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < n && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    // Trailing comma before } or ]
    if (ch === ',') {
      const next = peekNextNonWs(i + 1);
      if (next === '}' || next === ']') {
        i += 1;
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }
    // Bare Python / JS literals in value position
    if (ch === 'u' || ch === 'N' || ch === 'T' || ch === 'F') {
      const tail = input.slice(i);
      const literalMatch = /^(undefined|None|True|False)\b/.exec(tail);
      if (literalMatch) {
        const recent = out.slice(-16).join('');
        if (STRUCTURAL_BEFORE_VALUE.test(recent)) {
          const word = literalMatch[1];
          out.push(word === 'True' ? 'true' : word === 'False' ? 'false' : 'null');
          i += word.length;
          continue;
        }
      }
    }
    out.push(ch);
    i += 1;
  }
  return out.join('');
}

function asPlainObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value) && value.length === 1 && value[0] && typeof value[0] === 'object' && !Array.isArray(value[0])) {
    return value[0];
  }
  return null;
}

function tryParse(candidate) {
  try {
    const parsed = JSON.parse(candidate);
    const obj = asPlainObject(parsed);
    if (obj) return { ok: true, data: obj, repaired: false };
    return { ok: false, error: new Error('Root JSON value must be an object.') };
  } catch (err) {
    try {
      const repaired = repairJsonText(candidate);
      if (repaired !== candidate) {
        const parsed = JSON.parse(repaired);
        const obj = asPlainObject(parsed);
        if (obj) return { ok: true, data: obj, repaired: true };
      }
    } catch (repairErr) {
      return { ok: false, error: err, repairError: repairErr };
    }
    return { ok: false, error: err };
  }
}

/**
 * Extract a JSON object from an AI response string.
 * @param {string} raw
 * @returns {{ ok: true, data: Record<string, any>, repaired: boolean } | { ok: false, truncated: boolean, reason: string }}
 */
export function extractJsonObject(raw) {
  const text = stripEnvelope(raw);
  if (!text) return { ok: false, truncated: false, reason: 'The response is empty.' };

  const candidates = [];
  const seen = new Set();
  const add = (s) => {
    const trimmed = String(s ?? '').trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      candidates.push(trimmed);
    }
  };

  for (const block of extractFencedBlocks(text)) add(block);
  // Also tolerate a single opening ```json fence whose closing fence was cut off or omitted.
  const openFence = /^```(?:jsonc?|)\s*\r?\n([\s\S]+)$/i.exec(text);
  if (openFence) add(openFence[1].replace(/\r?\n```\s*$/, ''));
  add(text);
  for (const obj of findBalancedObjects(text)) add(obj);
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) add(text.slice(first, last + 1));

  let firstError = null;
  for (const candidate of candidates) {
    const result = tryParse(candidate);
    if (result.ok) return result;
    if (!firstError && candidate.startsWith('{')) firstError = result.error;
  }

  const balance = inspectJsonBalance(openFence ? openFence[1] : text);
  if (!balance.hasOpenBrace) {
    return {
      ok: false,
      truncated: false,
      reason: 'No JSON object (starting with {) was found in the response. Ask the AI to reply with JSON only.',
    };
  }
  if (balance.unclosedString || balance.unclosedBraces > 0 || balance.unclosedBrackets > 0) {
    const parts = [];
    if (balance.unclosedString) parts.push('an unclosed quote');
    if (balance.unclosedBraces > 0) parts.push(`${balance.unclosedBraces} unclosed {`);
    if (balance.unclosedBrackets > 0) parts.push(`${balance.unclosedBrackets} unclosed [`);
    return {
      ok: false,
      truncated: true,
      reason: `The JSON appears cut off before the end (${parts.join(', ')}). Copy the entire reply up to the final }, or ask the AI to continue where it stopped.`,
    };
  }

  const detail = firstError?.message ? ` (${firstError.message.slice(0, 140)})` : '';
  return {
    ok: false,
    truncated: false,
    reason: `The JSON has a syntax error${detail}. Ask the AI to fix its JSON syntax and return only the JSON object.`,
  };
}
