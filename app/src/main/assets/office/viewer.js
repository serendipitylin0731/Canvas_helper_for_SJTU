'use strict';
(() => {
  const theme = new URLSearchParams(location.search).get('theme');
  document.documentElement.dataset.theme = theme === 'dark' || theme === 'light' ? theme :
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const controls = document.getElementById('controls');
  const section = document.getElementById('section');
  const frame = document.getElementById('pages');
  const status = document.getElementById('status');
  const name = decodeURIComponent(location.hash.slice(1));
  const width = Math.max(240, document.documentElement.clientWidth);
  let worker, local, frameUrl, chosen, startupTimer, usingLocal = false;
  function report(text) { status.textContent = text; status.hidden = false; }
  function failure(reason) {
    const known = ['此文件已加密，请下载后用 Office 打开', '此文件没有可预览的页面', '无法读取本地文件'];
    report(known.includes(reason) ? reason : '无法显示此文档，请更新 Android System WebView，或下载后用 Office 打开。');
  }
  function show(html, index) {
    if (index !== chosen) return;
    const old = frameUrl;
    frameUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    frame.src = frameUrl;
    frame.hidden = false;
    status.hidden = true;
    if (old) URL.revokeObjectURL(old);
  }
  function render(index) {
    chosen = index;
    report('正在排版…');
    if (worker) worker.postMessage({ operation: 'render', index });
    else setTimeout(async () => {
      if (index !== chosen || !local) return;
      try { show(await local.render(index), index); } catch (e) { failure(e.message); }
    }, 0);
  }
  function list(choices) {
    section.replaceChildren();
    choices.forEach(view => section.add(new Option(view.name, String(view.index))));
    controls.hidden = choices.length < 2;
    render(choices[0].index);
  }
  async function fallBack() {
    if (usingLocal) return;
    usingLocal = true;
    clearTimeout(startupTimer);
    if (worker) { worker.terminate(); worker = null; }
    try {
      const { openSource } = await import('./engine.mjs');
      local = await openSource(name, width);
      list(local.choices);
    } catch (e) { failure(e.message); }
  }
  section.onchange = () => render(Number(section.value));
  window.addEventListener('pagehide', () => {
    clearTimeout(startupTimer);
    if (worker) worker.terminate();
    if (local) local.close();
    if (frameUrl) URL.revokeObjectURL(frameUrl);
  }, { once: true });
  try {
    worker = new Worker('worker.mjs', { type: 'module' });
    // Some System WebView versions cannot load module workers from intercepted HTTPS URLs.
    startupTimer = setTimeout(fallBack, 3500);
    worker.onerror = fallBack;
    worker.onmessage = ({ data }) => {
      if (usingLocal) return;
      if (data.ready) {
        clearTimeout(startupTimer);
        worker.postMessage({ operation: 'open', name, width });
      } else if (data.choices) list(data.choices);
      else if (data.html) show(data.html, data.index);
      else if (data.opening && /fetch|network|load|wasm|resource/i.test(data.error)) fallBack();
      else if (data.error) failure(data.error);
    };
  } catch (_) { fallBack(); }
})();
