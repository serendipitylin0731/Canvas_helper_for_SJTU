import { parse, renderSlideToSvg } from './vendor/ppt/core.js';

// Standalone data URLs also work in an opaque-origin, script-disabled document frame.
async function inlinePictures(svg) {
  const urls = new Set(svg.match(/blob:[A-Za-z0-9:/%.+_-]+/g) || []);
  for (const url of urls) {
    const response = await fetch(url);
    const blob = await response.blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let pos = 0; pos < bytes.length; pos += 8192)
      binary += String.fromCharCode(...bytes.subarray(pos, pos + 8192));
    const type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(blob.type) ? blob.type : 'application/octet-stream';
    svg = svg.split(url).join('data:' + type + ';base64,' + btoa(binary));
  }
  return svg;
}

export async function presentation(bytes) {
  const deck = await parse(bytes);
  if (!deck.slides.length) { deck.dispose?.(); throw new Error('此文件没有可预览的页面'); }
  const choices = deck.slides.map((_, i) => ({ index: i + 1, name: '第 ' + (i + 1) + ' 张' }));
  if (choices.length > 1 && choices.length <= 30 && bytes.length <= 8 * 1024 * 1024)
    choices.unshift({ index: 0, name: '全部幻灯片' });
  return {
    choices,
    async render(index) {
      const slides = index === 0 ? deck.slides : [deck.slides[index - 1]];
      const pages = [];
      for (const slide of slides) {
        const svg = renderSlideToSvg(deck, slide, { textMode: 'html' });
        pages.push('<section>' + await inlinePictures(svg) + '</section>');
      }
      return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<style>*{box-sizing:border-box}body{margin:0;background:#ebebeb}section{margin:0 auto 10px;background:white}section>svg{display:block;width:100%;height:auto}</style></head><body>' +
        pages.join('') + '</body></html>';
    },
    close() { deck.dispose?.(); }
  };
}
