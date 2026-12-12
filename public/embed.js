/* Abhi Developers quote widget. Add to any website:
   <script src="https://YOUR-SITE/embed.js" data-label="Get a quote" async></script> */
(function () {
  var s = document.currentScript; if (!s || window.__abhiLead) return; window.__abhiLead = 1;
  var base = new URL(s.src).origin, label = s.getAttribute('data-label') || 'Get a quote', color = s.getAttribute('data-color') || '#FFC61A';
  var src = s.getAttribute('data-source') || location.hostname;
  var b = document.createElement('button'); b.type = 'button'; b.textContent = label;
  b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;padding:12px 18px;border:2px solid #000;border-radius:999px;background:' + color + ';color:#000;font:700 15px/1 system-ui,sans-serif;box-shadow:3px 3px 0 #000;cursor:pointer';
  var wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center;padding:16px';
  wrap.innerHTML = '<div style="position:relative;width:min(620px,100%);height:min(720px,92vh);background:#fff;border:2px solid #000;border-radius:18px;overflow:hidden"><button type="button" aria-label="Close" style="position:absolute;top:8px;right:10px;z-index:1;border:0;background:none;font:700 22px system-ui;cursor:pointer">×</button><iframe title="' + label + '" style="width:100%;height:100%;border:0"></iframe></div>';
  var frame = wrap.querySelector('iframe');
  function open() { if (!frame.src) frame.src = base + '/start?embed=1&utm_source=' + encodeURIComponent(src) + '&utm_medium=widget'; wrap.style.display = 'flex'; }
  function close() { wrap.style.display = 'none'; }
  b.onclick = open; wrap.querySelector('button').onclick = close; wrap.onclick = function (e) { if (e.target === wrap) close(); };
  addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  addEventListener('message', function (e) { if (e.origin === base && e.data && e.data.type === 'abhi-lead') setTimeout(close, 2500); });
  document.body.appendChild(b); document.body.appendChild(wrap);
})();
