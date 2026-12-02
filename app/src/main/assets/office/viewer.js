'use strict';
(() => {
  const theme = new URLSearchParams(location.search).get('theme');
  document.documentElement.dataset.theme = theme === 'dark' || theme === 'light' ? theme :
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const controls = document.getElementById('controls');
  const section = document.getElementById('section');
  const frame = document.getElementById('pages');
  const status = document.getElementById('status');
  const localFile = location.pathname === '/office/index.html' && location.hash.startsWith('#name=')
    ? new URLSearchParams(location.hash.slice(1)) : null;
  const name = localFile ? localFile.get('name') : decodeURIComponent(location.hash.slice(1));
  const object = localFile?.get('blob');
  const imported = localFile?.get('local') || '';
  const source = /^\/api\/local-courses\/[1-9]\d*\/[1-9]\d*\/files\/[^/?#]+$/.test(imported) ? imported :
    object?.startsWith('blob:' + location.origin + '/') ? object : './source';
  const width = Math.max(240, document.documentElement.clientWidth);
  let worker, local, frameUrl, chosen, startupTimer, usingLocal = false;
  const viewport = document.getElementById('viewport');
  let rendered = '', slideRatios = [], parsed;
  function fitSlides() {
    if (slideRatios.length) {
      const height = slideRatios.reduce((total, ratio) => total + viewport.clientWidth * ratio + 10, 0);
      frame.style.height = Math.ceil(height) + 'px';
    } else { frame.style.removeProperty('height'); }
  }
  window.addEventListener('resize', fitSlides);

  // For a continuous PowerPoint deck, the trusted outer viewport owns the scroll offset.
  // The document itself remains in a script-disabled, opaque iframe.
  function viewedSlide() {
    let top = 0, best = -1, bestArea = -1;
    const start = viewport.scrollTop, end = start + viewport.clientHeight;
    slideRatios.forEach((ratio, index) => {
      const height = viewport.clientWidth * ratio;
      const visible = Math.max(0, Math.min(end, top + height) - Math.max(start, top));
      if (visible > bestArea + .5) { best = index; bestArea = visible; }
      top += height + 10;
    });
    return best;
  }
  function currentMaterial() {
    if (!rendered) return {title:name, hint:'资料正在排版，请稍后重试。'};
    if (!parsed) {
      // Template contents are inert. Never append the document or its scripts to the viewer.
      const template = document.createElement('template');
      template.innerHTML = rendered;
      parsed = template.content;
      parsed.querySelectorAll('head,script,link,meta,title,metadata,template,noscript,[hidden]').forEach(n => n.remove());
    }
    const index = viewedSlide();
    const slide = index >= 0 ? parsed.querySelectorAll('section')[index] : null;
    const label = index >= 0 ? '第 ' + (index + 1) + ' 张' : section.selectedOptions[0]?.textContent;
    const title = [name, label].filter(Boolean).join(' · ');
    if (!slide && label === '全部幻灯片')
      return {title, hint:'请先在预览菜单选择要附上的幻灯片。'};
    return {title,node:slide || parsed,slide:!!slide || /^第 [0-9]+ 张$/.test(label || '')};
  }
  window.officeChatContext = () => {
    const material = currentMaterial();
    if (!material.node) return {title:material.title,text:'',hint:material.hint};
    const walker = document.createTreeWalker(material.node, NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.parentElement?.closest('style,defs') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    const parts = [];
    let length = 0, item;
    while ((item = walker.nextNode())) {
      const value = item.textContent.trim();
      if (value) { parts.push(value); length += value.length + 1; }
      if (length >= 12000) break;
    }
    const text = parts.join(' ').slice(0, 12000);
    return {title:material.title + (length >= 12000 ? '（节选）' : ''), text};
  };
  async function picture(url) {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', .75);
    if (jpeg.length > 1500000) throw Error('图像过大');
    return jpeg;
  }
  window.officeChatAttachment = async model => {
    const context = window.officeChatContext();
    if (model !== 'qwen') return context;
    const material = currentMaterial();
    const svg = material.slide && material.node?.querySelector('svg');
    if (svg) {
      // Browsers can prohibit canvas export when SVG contains foreignObject. A single embedded
      // figure is still useful for a scan or an illustrated slide alongside its extracted text.
      if (!svg.querySelector('foreignObject')) {
        try {
          const copy = svg.cloneNode(true);
          const [, , width, height] = (copy.getAttribute('viewBox') || '').split(/\s+/).map(Number);
          if (width > 0 && height > 0) { copy.setAttribute('width', width); copy.setAttribute('height', height); }
          context.image = await picture('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy)));
        }
        catch (_) {}
      }
      if (!context.image) {
        const figures = svg.querySelectorAll('image,img');
        if (figures.length === 1) {
          const uri = figures[0].getAttribute('href') || figures[0].getAttribute('src') || figures[0].getAttributeNS('http://www.w3.org/1999/xlink','href');
          if (/^data:image\/(png|jpeg|webp);base64,/.test(uri || '')) {
            try { context.image = await picture(uri); context.title += ' · 插图'; } catch (_) {}
          }
        }
      }
    }
    return context;
  };
  function report(text,busy=true) { status.textContent = text; status.setAttribute('aria-busy',String(busy)); status.hidden = false; }
  function failure(reason) {
    const known = ['此文件已加密，请下载后用 Office 打开', '此文件没有可预览的页面', '无法读取本地文件'];
    report(known.includes(reason) ? reason : '无法显示此文档，请更新 Android System WebView，或下载后用 Office 打开。',false);
  }
  function show(html, index) {
    if (index !== chosen) return;
    rendered = html; parsed = null;
    slideRatios = [];
    if (index === 0 && section.selectedOptions[0]?.textContent === '全部幻灯片') {
      for (const match of html.matchAll(/<section>\s*<svg\b[^>]*?viewBox="0 0 ([\d.]+) ([\d.]+)"/gi)) {
        const ratio = Number(match[2]) / Number(match[1]);
        if (!(ratio > 0) || !Number.isFinite(ratio)) { slideRatios = []; break; }
        slideRatios.push(ratio);
      }
    }
    fitSlides(); viewport.scrollTop = 0;
    const old = frameUrl;
    frameUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    frame.src = frameUrl;
    frame.hidden = false;
    status.hidden = true;
    if (old) URL.revokeObjectURL(old);
  }
  function render(index) {
    chosen = index; rendered = ''; parsed = null;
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
      local = await openSource(name, width, source);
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
        worker.postMessage({ operation: 'open', name, width, source });
      } else if (data.choices) list(data.choices);
      else if (data.html) show(data.html, data.index);
      else if (data.opening && /fetch|network|load|wasm|resource/i.test(data.error)) fallBack();
      else if (data.error) failure(data.error);
    };
  } catch (_) { fallBack(); }
})();
