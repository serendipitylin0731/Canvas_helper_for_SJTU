const {test} = require('node:test');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('continuous PDF layout preserves mixed page sizes and bounds the visible tile memory', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-pdf-'));
  const bin = name => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', name) : name;
  try {
    const source = path.join(__dirname, '../app/src/main/java/cn/sjtu/canvashelper/PdfPageLayout.java');
    execFileSync(bin('javac'), ['-J-Xmx64m', '-J-XX:ActiveProcessorCount=2', '-d', out,
      source, path.join(__dirname, 'PdfPageLayoutTest.java')]);
    execFileSync(bin('java'), ['-Xmx24m', '-XX:ActiveProcessorCount=2', '-cp', out, 'cn.sjtu.canvashelper.PdfPageLayoutTest']);
  } finally {
    fs.rmSync(out, {recursive: true, force: true});
  }
});
