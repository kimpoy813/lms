// The AI service behind the teacher's assistant: either the zero-key built-in assistant
// (services/aiBuiltin.js), an OpenAI-compatible chat-completions API configured via env or
// Administration -> Settings (services/aiConfig.js), or Vercel's AI Gateway.
//
// Design rules for every AI feature in Discenda:
//   • Keys stay on the server; the browser never talks to the provider.
//   • Nothing generated reaches students by itself. Output is stored as a DRAFT that a teacher
//     has to review, can edit, and must approve explicitly.
//   • When turned off (`none`) without a stored configuration, features answer 503 AI_UNAVAILABLE.
import { extractJsonObject } from '../lib/aiJson.js';
import { AppError, unavailable } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { platformIdentityToken } from '../lib/vercel.js';
import { resolveIdentity } from '../lib/vercelIdentity.js';
import { builtinCompletion } from './aiBuiltin.js';
import { getEffectiveAiConfig } from './aiConfig.js';
import { AiProviderError, chatCompletion, identityMayGoTo } from './aiProvider.js';

/**
 * What the service is asked with: the configured key, or for Vercel's AI Gateway the identity of
 * the Vercel project, which Vercel hands to every request (and replaces every hour, so it is read
 * each time and never kept).
 */
function bearer(cfg) {
  if (cfg.apiKey) return cfg.apiKey;
  if (!cfg.usesProjectIdentity) return '';
  // The identity is for Vercel's gateway alone; an address that leads elsewhere does not get it.
  if (!identityMayGoTo(cfg.baseUrl)) {
    throw new AiProviderError('identity', 'The identity of the Vercel project is only used with Vercel’s AI Gateway.', { detail: 'AI_BASE_URL points somewhere else. Remove it to ask Vercel’s AI Gateway, or set AI_API_KEY to a key of the service it names.' });
  }
  const identity = resolveIdentity({ requestToken: platformIdentityToken() });
  if (!identity.credentials) {
    throw new AiProviderError('identity', 'The Vercel project has no identity to ask the AI Gateway with.', { detail: identity.problem ?? 'no identity token came with this request (Vercel: Project Settings → Security → Secure Backend Access with OIDC)' });
  }
  return identity.credentials.token;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A second try is only worth starting with this much of the time left. */
const WORTH_ASKING_AGAIN_MS = 10_000;

async function httpTransport({ cfg, messages, json, maxTokens }) {
  // AI_TIMEOUT_MS is the time for the whole exchange, a second try included: on Vercel the
  // request itself is cut off soon after, and the teacher should get this application's answer.
  const deadline = Date.now() + cfg.timeoutMs;
  const request = { baseUrl: cfg.baseUrl, model: cfg.model, messages, json, maxTokens: Math.min(maxTokens ?? cfg.maxOutputTokens, cfg.maxOutputTokens) };
  try {
    return await chatCompletion({ ...request, bearer: bearer(cfg), timeoutMs: cfg.timeoutMs });
  } catch (err) {
    // Free allowances count requests per minute. A short wait is often all it takes; a long one
    // is the teacher's to decide.
    if (!(err instanceof AiProviderError) || err.kind !== 'busy') throw err;
    const waitMs = (err.retryAfterSeconds ?? 3) * 1000;
    if (waitMs > 8000 || deadline - Date.now() - waitMs < WORTH_ASKING_AGAIN_MS) throw err;
    await sleep(waitMs);
    return chatCompletion({ ...request, bearer: bearer(cfg), timeoutMs: deadline - Date.now() });
  }
}

/**
 * A link is shown to the administrator only when it leads to Vercel's own site, which is who
 * names one. What a service writes in an error is not trusted any further than that.
 */
export function vercelPage(link) {
  try {
    const url = new URL(String(link ?? ''));
    return url.protocol === 'https:' && url.hostname === 'vercel.com' && !url.username && !url.password && !url.port ? url.href : null;
  } catch {
    return null;
  }
}

// What this instance of the API saw last, for the administrator (each instance has its own view).
const health = { lastSuccessAt: null, lastFailureAt: null, lastFailure: null };
export const aiHealth = () => ({ ...health });

/** A refusal of the service → what the teacher is told. What the service said goes to the log and to the administrator. */
function providerProblem(err) {
  const known = err instanceof AiProviderError;
  health.lastFailureAt = new Date().toISOString();
  health.lastFailure = known ? { kind: err.kind, message: err.message, detail: err.detail || null, link: vercelPage(err.link) } : { kind: 'failed', message: 'The AI service could not complete the request.', detail: String(err?.message ?? err).slice(0, 300), link: null };
  logger.warn({ kind: health.lastFailure.kind, detail: health.lastFailure.detail }, 'AI request failed');
  const kind = health.lastFailure.kind;
  if (kind === 'busy') return new AppError(503, 'AI_BUSY', 'The AI service has too many requests right now. Wait a minute, then try again.', { retryAfterSeconds: known ? err.retryAfterSeconds ?? 60 : 60 });
  if (kind === 'timeout' || err?.name === 'AbortError') return new AppError(502, 'AI_FAILED', 'The AI service took too long to answer. Please try again.');
  if (kind === 'size') return new AppError(422, 'AI_TOO_LARGE', 'That is more than the AI service set up here takes at once. Ask for fewer items, or draft from a topic or a shorter module.');
  // The account or the configuration: trying again does not help, an administrator has to look.
  if (['identity', 'verification', 'credit', 'budget', 'model', 'restricted'].includes(kind)) {
    return new AppError(503, 'AI_NEEDS_ATTENTION', 'The AI service did not accept the request, and trying again will not help. An administrator can see the reason under Administration → Settings.');
  }
  return new AppError(502, 'AI_FAILED', 'The AI service could not complete the request. Please try again.');
}

let transport = null;
/** Tests replace the provider with a fake. Pass null to restore the default. */
export function setAiTransport(fn) {
  transport = fn;
}

export async function aiConfigured() {
  if (transport) return true;
  const cfg = await getEffectiveAiConfig();
  return cfg.configured;
}

export async function aiStatus() {
  if (transport) {
    return { configured: true, provider: 'test', model: 'test-model', askedWith: 'test', message: null };
  }
  const cfg = await getEffectiveAiConfig();
  return {
    configured: cfg.configured,
    provider: cfg.provider,
    model: cfg.configured ? cfg.model : null,
    askedWith: cfg.askedWith,
    message: cfg.configured
      ? null
      : 'AI assistance is not set up on this server. An administrator can enable the built-in free assistant or connect an AI service under Administration → Settings.',
  };
}

const cost = (promptTokens, completionTokens, cfg) =>
  Math.round(((promptTokens / 1000) * (cfg?.inputCostPer1k ?? 0) + (completionTokens / 1000) * (cfg?.outputCostPer1k ?? 0)) * 1e6) / 1e6;

/**
 * One chat completion.
 * @returns {Promise<{ content: string, model: string, promptTokens: number, completionTokens: number, estimatedCost: number }>}
 */
export async function chat({ system, user, json = false, maxTokens, task = null }) {
  const cfg = transport ? null : await getEffectiveAiConfig();
  if (!transport && !cfg?.configured) throw unavailable('AI assistance is not set up on this server.', 'AI_UNAVAILABLE');
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  let out;
  try {
    if (transport) out = await transport({ messages, json, maxTokens, task });
    else if (cfg.provider === 'builtin') out = await builtinCompletion({ messages, json, maxTokens, task });
    else out = await httpTransport({ cfg, messages, json, maxTokens });
  } catch (err) {
    throw providerProblem(err);
  }
  health.lastSuccessAt = new Date().toISOString();
  if (!out.content || !String(out.content).trim()) throw new AppError(502, 'AI_FAILED', 'The AI service returned an empty answer. Please try again.');
  if (out.finishReason === 'length' && json) throw new AppError(502, 'AI_FAILED', 'The answer was cut off because it was too long. Ask for a shorter module or fewer items.');
  return {
    content: String(out.content),
    model: out.model ?? 'unknown',
    promptTokens: out.promptTokens ?? 0,
    completionTokens: out.completionTokens ?? 0,
    estimatedCost: cost(out.promptTokens ?? 0, out.completionTokens ?? 0, cfg),
  };
}

/** Chat completion whose answer must be a JSON object. Fences, prose, and minor syntax slips are tolerated. */
export async function chatJson(options) {
  const out = await chat({ ...options, json: true });
  const extracted = extractJsonObject(out.content);
  if (extracted.ok) return { ...out, data: extracted.data };
  if (extracted.truncated) {
    throw new AppError(502, 'AI_FAILED', 'The answer was cut off because it was too long. Ask for a shorter module or fewer items.');
  }
  throw new AppError(502, 'AI_FAILED', 'The AI service returned an answer that could not be read. Please try again.');
}

/**
 * Is the AI service in working order? One small request, asked the way a draft is asked for.
 * Never throws: the answer says what happened, for the administrator.
 * @returns {Promise<{ ok: boolean, provider: string, model: string | null, askedWith: string | null, ms?: number, answer?: string, failure?: object }>}
 */
export async function checkAi() {
  const status = await aiStatus();
  const about = { provider: status.provider, model: status.model, askedWith: status.askedWith };
  if (!status.configured) return { ok: false, ...about, failure: { kind: 'off', message: 'No AI service is set up.', detail: null, link: null } };
  const started = Date.now();
  try {
    const out = await chatJson({
      system: 'You are an instructional designer helping a college teacher. Answer with one JSON object and nothing else.',
      user: 'Answer with this JSON object, filled in: { "ok": true, "question": one short multiple-choice question about photosynthesis, "choices": [four short answers], "correct": the index of the right one }',
      // Room to think: models that reason first count that against the length of the answer.
      maxTokens: 2000,
    });
    const usable = typeof out.data.question === 'string' && Array.isArray(out.data.choices) && out.data.choices.length >= 2;
    return usable
      ? { ok: true, ...about, model: out.model, ms: Date.now() - started, answer: String(out.data.question).slice(0, 200) }
      : { ok: false, ...about, model: out.model, ms: Date.now() - started, failure: { kind: 'failed', message: 'The AI service answered, but not with what was asked for. Another model may do better.', detail: out.content.slice(0, 200), link: null } };
  } catch (err) {
    // chat() has noted what the service said; an answer that could not be read has only its message.
    const noted = health.lastFailureAt && Date.parse(health.lastFailureAt) >= started ? health.lastFailure : null;
    return { ok: false, ...about, ms: Date.now() - started, failure: noted ?? { kind: 'failed', message: err.message, detail: null, link: null } };
  }
}
