// Keep a useful explanation visible if the app's module bundle cannot start.
// This is intentionally plain JavaScript so it also runs on older mobile browsers.
(function () {
  var started = false;
  var status = document.getElementById('boot-status');
  var retry = document.getElementById('boot-retry');
  var timer;

  function show(message) {
    if (started || !status) return;
    var title = status.querySelector('strong');
    if (title) title.textContent = message;
  }

  if (retry) retry.addEventListener('click', function () { window.location.reload(); });

  window.discendaAppStarted = function () {
    started = true;
    if (timer) window.clearTimeout(timer);
    if (status) {
      status.hidden = true;
      if (status.style) status.style.display = 'none';
    }
  };

  window.addEventListener('error', function (event) {
    if (started) return;
    if (event.target === window || (event.target && event.target.tagName === 'SCRIPT')) {
      show('Discenda could not load its app code. Check the connection and reload.');
    }
  }, true);

  window.addEventListener('unhandledrejection', function () {
    if (!started) show('Discenda hit a startup error. Reload the page; if it repeats, tell your school the device, browser and time.');
  });

  timer = window.setTimeout(function () {
    if (!started) show('Discenda is taking longer than expected. Reload, update Safari or Chrome, or try another network.');
  }, 25000);
})();
