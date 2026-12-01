const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('text encodings, delimited tables and ZIP directory previews', () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-text-'));
  const bin = name => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', name) : name;
  try {
    execFileSync(bin('javac'), ['-J-Xmx64m', '-J-XX:ActiveProcessorCount=2', '-encoding', 'UTF-8', '-d', output,
      path.join(__dirname, '../app/src/main/java/cn/sjtu/canvashelper/PreviewText.java'),
      path.join(__dirname, '../app/src/main/java/cn/sjtu/canvashelper/PreviewFormat.java'), path.join(__dirname, 'PreviewTextTest.java')]);
    execFileSync(bin('java'), ['-Xmx32m', '-XX:ActiveProcessorCount=2', '-cp', output, 'cn.sjtu.canvashelper.PreviewTextTest', output]);
  } finally {
    fs.rmSync(output, { recursive: true, force: true });
  }
});
