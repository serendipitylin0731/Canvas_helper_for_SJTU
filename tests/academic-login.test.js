const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('school login redirects, cookies, callback encoding and blank-page recovery', () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-academic-'));
  const sources = path.join(__dirname, '../app/src/main/java/cn/sjtu/canvashelper');
  const classes = ['AcademicEntry', 'AcademicNavigation', 'AcademicPageWait', 'AcademicRecovery'];
  const bin = name => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', name) : name;
  try {
    const files = classes.flatMap(name => [
      path.join(sources, name + '.java'), path.join(__dirname, name + 'Test.java'),
    ]);
    files.push(path.join(sources, 'AcademicIdentity.java'));
    execFileSync(bin('javac'), ['-J-Xmx96m', '-J-XX:ActiveProcessorCount=2', '-encoding', 'UTF-8', '-d', output, ...files]);
    for (const name of classes) {
      execFileSync(bin('java'), ['-Xmx48m', '-XX:ActiveProcessorCount=2', '-cp', output, 'cn.sjtu.canvashelper.' + name + 'Test']);
    }
  } finally {
    fs.rmSync(output, { recursive: true, force: true });
  }
});
