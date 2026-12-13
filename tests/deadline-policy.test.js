const {test} = require('node:test');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Android reminders detect time and deadline changes without repeating a window', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'deadline-policy-'));
  const executable = name => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', name) : name;
  try {
    execFileSync(executable('javac'), ['-J-Xmx64m', '-J-XX:ActiveProcessorCount=2', '-d', out,
      path.join(__dirname, '../app/src/main/java/cn/sjtu/canvashelper/DeadlinePolicy.java'),
      path.join(__dirname, 'DeadlinePolicyTest.java')]);
    execFileSync(executable('java'), ['-Xmx24m', '-XX:ActiveProcessorCount=2', '-cp', out, 'cn.sjtu.canvashelper.DeadlinePolicyTest']);
  } finally {
    fs.rmSync(out, {recursive:true, force:true});
  }
});
