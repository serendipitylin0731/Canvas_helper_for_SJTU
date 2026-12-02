const {test} = require('node:test');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Android AI service origin, course material boundaries and shared 20/minute quota', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-ai-'));
  const bin = name => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', name) : name;
  const src = path.join(__dirname, '../app/src/main/java/cn/sjtu/canvashelper');
  try {
    execFileSync(bin('javac'), ['-J-Xmx64m', '-J-XX:ActiveProcessorCount=2', '-d', out,
      path.join(src,'AiAddress.java'), path.join(src,'AiQuota.java'), path.join(__dirname,'AiPolicyTest.java')]);
    execFileSync(bin('java'), ['-Xmx24m','-XX:ActiveProcessorCount=2','-cp',out,'cn.sjtu.canvashelper.AiPolicyTest']);
  } finally { fs.rmSync(out, {recursive: true, force: true}); }
});
