import { openSource } from './engine.mjs';
let document;
self.onmessage = async ({ data }) => {
  try {
    if (data.operation === 'open') {
      document = await openSource(data.name, data.width, data.source);
      self.postMessage({ choices: document.choices });
    } else if (data.operation === 'render') {
      self.postMessage({ index: data.index, html: await document.render(data.index) });
    }
  } catch (e) { self.postMessage({ error: e.message || '文档渲染失败', opening: data.operation === 'open' }); }
};
self.postMessage({ ready: true });
