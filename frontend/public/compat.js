// Small ES5 compatibility helpers, loaded before the application modules.
// Keep this file free of modern syntax so older Safari/Chrome can run it.
(function () {
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function (index) {
        var length = this.length >>> 0;
        var position = Number(index) || 0;
        position = position < 0 ? Math.ceil(position) : Math.floor(position);
        if (position < 0) position += length;
        return position < 0 || position >= length ? undefined : this[position];
      },
    });
  }
})();
