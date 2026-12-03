const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Model = require('../app/src/main/assets/model.js');

const app = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/app.js'), 'utf8');
const key = 'ustudentpersonalEvents';

function client(protocol, locks) {
  const values = new Map();
  const context = vm.createContext({
    Model, window: {}, Device: { invoke() {} }, setInterval() {},
    document: { querySelector() {}, addEventListener() {} },
    location: { protocol }, navigator: { locks },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });
  const run = code => vm.runInContext(code, context);
  run(app);
  run("state = { user: 'student' }");
  return { values, run };
}

const append = "updatePersonalEvents('student', rows => rows.concat([{id:'a'}, {id:'b'}]))";

test('Android file origin appends the whole batch to existing personal events and preserves unreadable data', () => {
  const { values, run } = client('file:', { request: () => assert.fail('file origin requested a web lock') });
  values.set(key, '[{"id":"old"}]');
  run(append);
  assert.deepEqual(JSON.parse(values.get(key)), [{ id: 'old' }, { id: 'a' }, { id: 'b' }]);
  values.set(key, 'invalid');
  assert.throws(() => run(append), /无法读取/);
  assert.equal(values.get(key), 'invalid');
});

test('a waiting batch reads the latest events and checks the account after acquiring its lock', async () => {
  let release;
  const locks = { request: (name, action) => {
    assert.equal(name, key);
    return new Promise(resolve => { release = resolve; }).then(action);
  } };
  const { values, run } = client('https:', locks);
  const first = run(append);
  values.set(key, '[{"id":"another-tab"}]');
  release();
  await first;
  const saved = values.get(key);
  assert.deepEqual(JSON.parse(saved), [{ id: 'another-tab' }, { id: 'a' }, { id: 'b' }]);
  const second = run(append);
  run("state.user = 'another-student'");
  release();
  await assert.rejects(second, /账号已切换/);
  assert.equal(values.get(key), saved);
  assert.equal(values.size, 1);
});
