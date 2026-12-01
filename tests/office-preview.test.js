const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function fixture(name) { return readFileSync(join(__dirname, 'fixtures', 'office', name)); }

test('PowerPoint shows two slide canvases, original image geometry and embedded PNG bytes', async () => {
  const { presentation } = await import('../app/src/main/assets/office/presentation.mjs');
  const document = await presentation(fixture('slides.pptx'));
  try {
    assert.deepEqual(document.choices.map(view => view.index), [0,1,2]);
    const html = await document.render(0);
    assert.equal((html.match(/<section>/g) || []).length, 2);
    assert.match(html, /viewBox="0 0 960 540"/);
    assert.match(html, /translate\(192 96\)/);
    assert.match(html, /<image href="data:image\/png;base64,iVBOR[^"]+" width="288" height="192"/);
    assert.match(html, /First slide/);
    assert.match(html, /Second slide/);
    const second = await document.render(2);
    assert.doesNotMatch(second, /First slide|data:image\/png/);
    assert.match(second, /Second slide/);
  } finally { document.close(); }
});

test('Word preserves images and tables; Excel exposes both named, independent worksheets', async () => {
  const { Odr } = await import('../app/src/main/assets/office/vendor/index.js');
  const { decode } = await import('../app/src/main/assets/office/engine.mjs');
  const engine = await Odr.load();
  const text = decode(engine, fixture('text.docx'), 'text.docx', 360);
  try {
    const html = text.render(text.choices[0].index);
    assert.match(html, /Word preview/);
    assert.match(html, /data:image\/png;base64,iVBOR/);
    assert.match(html, /<table[\s>]/);
    assert.match(html, /Second cell/);
  } finally { text.close(); }
  const sheet = decode(engine, fixture('table.xlsx'), 'table.xlsx', 360);
  try {
    assert.deepEqual(sheet.choices.map(view => view.name), ['Scores','Notes']);
    assert.match(sheet.render(sheet.choices[0].index), /96/);
    const second = sheet.render(sheet.choices[1].index);
    assert.match(second, /Other worksheet/);
    assert.doesNotMatch(second, />Project</);
  } finally { sheet.close(); }
});
