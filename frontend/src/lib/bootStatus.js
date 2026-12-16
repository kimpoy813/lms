// Dismisses the static #boot-status fallback in index.html once the app bundle starts.
// Also removes the node directly so a missing or blocked /boot-status.js (for instance when
// opening from an older cached service worker shell offline) can never leave it stuck on screen.
export function dismissBootStatus() {
  if (typeof window !== 'undefined') window.discendaAppStarted?.();
  const status = typeof document !== 'undefined' ? document.getElementById('boot-status') : null;
  if (!status) return;
  status.hidden = true;
  if (status.style) status.style.display = 'none';
  if (typeof status.remove === 'function') status.remove();
}
