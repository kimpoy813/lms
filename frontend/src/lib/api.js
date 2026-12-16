// The only place that talks to the server.
//
// • Session: an HTTP-only cookie the browser manages; nothing sensitive is kept in JS storage.
// • CSRF: every state-changing request echoes the session's token in X-CSRF-Token.
// • Errors: thrown as ApiError with the server's message, code and per-field messages.

import { formatLimit } from './format.js';
import { reducePhotos } from './photos.js';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    /** { fieldName: message } for validation errors */
    this.fields = details?.fields ?? null;
  }
}

let csrfToken = null;
let uploadLimit = null;
// A platform administrator works in one school at a time; the choice rides on every request, and
// a school's own administrator never sends one (the server would ignore it anyway). The choice is
// remembered in localStorage, and it is read here so that even the first request of a reload —
// the session request itself — already names the school the administrator was working in.
const PICKED_SCHOOL_KEY = 'discenda.school';
let schoolHeader = typeof localStorage === 'undefined' ? null : localStorage.getItem(PICKED_SCHOOL_KEY);
let photoThreshold = 0;
const listeners = { unauthorized: null, passwordChange: null, photosReduced: null };

export const setCsrfToken = (token) => {
  csrfToken = token ?? null;
};
/** Choose the school a platform administrator is working in (null = the default one). */
export const setSchoolHeader = (id) => {
  schoolHeader = id ? String(id) : null;
  if (typeof localStorage === 'undefined') return;
  if (schoolHeader) localStorage.setItem(PICKED_SCHOOL_KEY, schoolHeader);
  else localStorage.removeItem(PICKED_SCHOOL_KEY);
};
/** The largest single file the server accepts, in bytes (it says so when the session starts). */
export const setUploadLimit = (bytes) => {
  uploadLimit = bytes > 0 ? bytes : null;
};
/** Photos above this many bytes are made smaller before they are sent (0 = never); see lib/photos.js. */
export const setPhotoReduction = (bytes) => {
  photoThreshold = bytes > 0 ? bytes : 0;
};
/** Called with [{ name, from, to }] whenever photos were made smaller on the way out. */
export const onPhotosReduced = (fn) => {
  listeners.photosReduced = fn;
};
/** The auth layer registers what should happen when the session ends or a password change is required. */
export const onAuthEvent = (name, fn) => {
  listeners[name] = fn;
};

function buildUrl(path, query) {
  const url = `/api${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, value instanceof Date ? value.toISOString() : String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function parseError(res) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* not JSON */
  }
  const e = payload?.error;
  if (e) return new ApiError(res.status, e.code ?? 'ERROR', e.message ?? 'Something went wrong.', e.details);
  if (res.status === 413) {
    return new ApiError(413, 'FILE_TOO_LARGE', uploadLimit ? `That is too large to send. One file can be at most ${formatLimit(uploadLimit)}.` : 'That file is too large.');
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) return new ApiError(res.status, 'SERVER_UNAVAILABLE', 'The server is not responding right now. Please try again in a moment.');
  return new ApiError(res.status, 'ERROR', `The request failed (${res.status}).`);
}

// `keepalive` lets a small request finish although the page is being closed (a quiz reporting that
// its page was left). The request needs the CSRF header, which is why it is not a beacon.
async function send(method, path, { body, query, signal, form, keepalive } = {}, retried = false) {
  const headers = { Accept: 'application/json' };
  if (schoolHeader) headers['X-School'] = schoolHeader;
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(buildUrl(path, query), { method, headers, credentials: 'same-origin', signal, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined), ...(keepalive ? { keepalive: true } : {}) });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', navigator.onLine === false ? 'You are offline. Check your connection and try again.' : 'Could not reach the server. Check your connection and try again.');
  }
  if (res.ok) return res;
  const error = await parseError(res);
  // The token can go stale when the session was renewed in another tab: fetch a fresh one once.
  if (error.code === 'BAD_CSRF_TOKEN' && !retried) {
    try {
      const session = await send('GET', '/auth/session');
      csrfToken = (await session.json()).data.csrfToken;
      return send(method, path, { body, query, signal, form, keepalive }, true);
    } catch {
      /* fall through to the original error */
    }
  }
  if (error.status === 401 && error.code === 'UNAUTHENTICATED' && !path.startsWith('/auth/')) listeners.unauthorized?.();
  if (error.code === 'PASSWORD_CHANGE_REQUIRED') listeners.passwordChange?.();
  throw error;
}

async function json(method, path, options) {
  const res = await send(method, path, options);
  if (res.status === 204) return { data: null, meta: null };
  const payload = await res.json();
  return { data: payload.data, meta: payload.meta ?? null };
}

// ── Uploads over a phone network ─────────────────────────────────────────────
// A student on mobile data is the usual uploader, and mobile data drops: the request ends with
// no answer at all, which the browser reports as a failed fetch ("Could not reach the server"),
// and the file is gone from the page. Uploading again by hand is easy to get wrong — the family
// with the file may already be closed, and the person does not know how much was sent — so a
// dropped upload is retried here, from the start of the file, a few times with a growing pause.
// Only failures that say nothing was done are retried: a refused file (too large, not allowed)
// and a refused session are answers, and asking again would change nothing.

/** How long one attempt may take before it is treated as stalled and tried again. */
const UPLOAD_ATTEMPT_MS = 120_000;
/** Pauses between attempts, in milliseconds: after the first, second, third and fourth try. */
const UPLOAD_RETRY_PAUSES = [1_000, 3_000, 8_000, 20_000];
/** Failures worth another attempt: no answer at all, a gateway, or the platform timing out. */
const RETRYABLE_UPLOAD = new Set([0, 408, 502, 503, 504]);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One file, one request — repeated while the failure says the request never arrived.
 * @param {File} file
 * @param {string} path
 * @param {string} field
 */
async function uploadOne(file, path, field) {
  for (let attempt = 0; ; attempt += 1) {
    const form = new FormData();
    form.append(field, file, file.name);
    // A request that stops moving (the phone changed network, the tunnel died) is cut off
    // instead of leaving the page saying "Uploading…" for ever.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPLOAD_ATTEMPT_MS);
    try {
      return (await json('POST', path, { form, signal: controller.signal })).data;
    } catch (err) {
      const stalled = err?.name === 'AbortError';
      const status = stalled ? 0 : err?.status ?? 0;
      const pauseMs = UPLOAD_RETRY_PAUSES[attempt];
      const offline = navigator.onLine === false;
      if (!offline && RETRYABLE_UPLOAD.has(status) && pauseMs !== undefined) {
        await pause(pauseMs);
        continue;
      }
      // An answer from the server (not allowed, too large, not signed in) already says what is
      // wrong: pass it on as it is. Only a failure with no answer needs a message of its own.
      if (status !== 0) throw err;
      // Nothing was stored, so the person can simply choose the file again — say so plainly.
      const reason = offline
        ? 'You are offline, so it was not sent.'
        : stalled
          ? 'The connection stopped responding, so it was not sent.'
          : `The server could not be reached, so it was not sent.`;
      throw new ApiError(status, stalled ? 'UPLOAD_TIMEOUT' : 'NETWORK', `“${file.name}” could not be uploaded. ${reason} Check your connection and try again.`);
    } finally {
      clearTimeout(timer);
    }
  }
}

async function saveDownload(res, fallbackName) {
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const utf = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  const name = utf ? decodeURIComponent(utf[1]) : plain ? plain[1] : fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return name;
}

export const api = {
  get: async (path, query, options) => (await json('GET', path, { ...options, query })).data,
  /** Like get, but returns { data, meta } (pagination and other list metadata). */
  list: (path, query, options) => json('GET', path, { ...options, query }),
  post: async (path, body = {}, options) => (await json('POST', path, { ...options, body })).data,
  put: async (path, body = {}, options) => (await json('PUT', path, { ...options, body })).data,
  patch: async (path, body = {}, options) => (await json('PATCH', path, { ...options, body })).data,
  delete: async (path, body, options) => (await json('DELETE', path, { ...options, body })).data,

  /** POST a multipart form (e.g. one document to be parsed). `fields` is { name: File | string }. */
  async postForm(path, fields) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value, value instanceof File ? value.name : undefined);
    return (await json('POST', path, { form })).data;
  },

  /**
   * Upload files; resolves to [{ id, name, mimeType, sizeBytes }].
   *
   * Photos above the size the server names are first made smaller, here in the browser: a phone
   * photo is often larger than a host accepts in one request.
   *
   * Each file travels in its own request: some hosts cap the size of a request, and several
   * files in one would add up. A file over the server's limit is refused here, before any bytes
   * are sent — a host that enforces the cap answers with an error page, not a useful message.
   * If a later file fails, the error carries the ones already stored as `err.saved` (and the name
   * of the file that did not make it, as `err.fileName`, so the person can choose to try again).
   */
  async upload(files, path = '/files', field = 'files') {
    const { files: list, reduced } = await reducePhotos([...files], { threshold: photoThreshold, limit: uploadLimit ?? 0 });
    if (reduced.length > 0) listeners.photosReduced?.(reduced);
    const tooLarge = uploadLimit ? list.find((file) => file.size > uploadLimit) : null;
    if (tooLarge) {
      throw new ApiError(413, 'FILE_TOO_LARGE', `“${tooLarge.name}” is larger than ${formatLimit(uploadLimit)}, the most this site accepts for one file. A larger file can be shared as a link instead, for example from Google Drive or OneDrive.`);
    }
    const saved = [];
    for (const file of list) {
      try {
        saved.push(...(await uploadOne(file, path, field)));
      } catch (err) {
        err.saved = saved;
        err.fileName = file.name;
        throw err;
      }
    }
    return saved;
  },

  /** Download a protected file or export and hand it to the browser's "save" flow. */
  async download(path, query, fallbackName = 'download') {
    const res = await send('GET', path, { query });
    return saveDownload(res, fallbackName);
  },

  /** POST a JSON payload and download the generated file returned by the server. */
  async downloadPost(path, body = {}, query, fallbackName = 'download') {
    const res = await send('POST', path, { body, query });
    return saveDownload(res, fallbackName);
  },

  /** POST an uploaded template and download the populated file returned by the server. */
  async downloadForm(path, fields, query, fallbackName = 'download') {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) {
      if (value instanceof File) form.append(name, value, value.name);
      else form.append(name, value);
    }
    const res = await send('POST', path, { form, query });
    return saveDownload(res, fallbackName);
  },
};

/** URL of a protected file for <img>, <video> or "open in new tab" (the cookie authorises it). */
export const fileUrl = (id, { inline = true } = {}) => (id ? `/api/files/${id}${inline ? '/view' : ''}` : null);

/** Message suitable for a toast. */
export const errorMessage = (err) => (err instanceof ApiError ? err.message : err?.message || 'Something went wrong. Please try again.');
