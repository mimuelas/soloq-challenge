// Sample pages only: light/dark toggle (remembered) and a small switcher between the four visual directions.
(function () {
  var KEY = 'soloq-theme';
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;

  function current() {
    return root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  }
  var SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g></svg>';
  var MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor"/></svg>';

  function paint(btn) {
    var dark = current() === 'dark';
    btn.innerHTML = dark ? SUN : MOON;
    btn.setAttribute('aria-label', dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
    btn.title = btn.getAttribute('aria-label');
  }

  document.addEventListener('DOMContentLoaded', function () {
    var host = document.querySelector('.masthead-inner') || document.body;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-toggle';
    paint(btn);
    btn.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      try { localStorage.setItem(KEY, next); } catch (e) {}
      paint(btn);
    });
    host.appendChild(btn);

    var here = (location.pathname.match(/muestra-([a-d])\.html$/) || [])[1];
    var names = { a: 'A', b: 'B', c: 'C', d: 'D' };
    var bar = document.createElement('nav');
    bar.setAttribute('aria-label', 'Muestras de diseño');
    bar.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9999;display:flex;gap:4px;padding:4px;border-radius:8px;background:rgba(20,20,20,.82);backdrop-filter:blur(6px);font:600 12px/1 system-ui,sans-serif';
    var links = [['', 'Actual', 'index.html']].concat(Object.keys(names).map(function (k) { return [k, names[k], 'muestra-' + k + '.html']; }));
    links.forEach(function (l) {
      var a = document.createElement('a');
      a.href = l[2] + location.hash;
      a.textContent = l[1];
      var on = (l[0] || '') === (here || '');
      a.style.cssText = 'padding:6px 9px;border-radius:5px;text-decoration:none;color:' + (on ? '#111' : '#eee') + ';background:' + (on ? '#fff' : 'transparent');
      bar.appendChild(a);
    });
    document.body.appendChild(bar);
  });
})();
