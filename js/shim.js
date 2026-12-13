/* Lapisan keserasian: antara muka asal memanggil google.script.run.X(...).
 * Di sini panggilan itu dihalakan ke API Firebase (js/api.js). */
(function () {
  var resolveFn, rejectFn;
  window.__klReady = new Promise(function (res, rej) { resolveFn = res; rejectFn = rej; });
  window.__klResolve = resolveFn;
  window.__klReject = rejectFn;
  window.__klReady.catch(function () {});

  window.KL_URL_PARAM = function (name) {
    try { return (new URLSearchParams(location.search).get(name) || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); } catch (e) { return ''; }
  };
  window.KL_PATHS = {
    participant: new URL('./', location.href).href.split('?')[0].split('#')[0],
    admin: new URL('admin.html', location.href).href.split('?')[0]
  };

  function makeRunner(onOk, onErr) {
    return new Proxy({}, {
      get: function (_t, name) {
        if (name === 'withSuccessHandler') return function (fn) { return makeRunner(fn, onErr); };
        if (name === 'withFailureHandler') return function (fn) { return makeRunner(onOk, fn); };
        if (name === 'withUserObject') return function () { return makeRunner(onOk, onErr); };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          window.__klReady
            .then(function (api) {
              if (typeof api[name] !== 'function') throw new Error('Fungsi tidak wujud: ' + String(name));
              return api[name].apply(null, args);
            })
            .then(function (res) { if (onOk) onOk(res); })
            .catch(function (err) {
              if (window.console) console.error('[KuizLive] ' + String(name), err);
              var e = err instanceof Error ? err : new Error(String(err && err.message || err));
              if (/PERMISSION_DENIED|permission/i.test(e.message)) e.message = 'Akses ditolak oleh peraturan keselamatan. (' + e.message + ')';
              if (onErr) onErr(e);
            });
        };
      }
    });
  }
  window.google = { script: { run: makeRunner(null, null) } };
})();
