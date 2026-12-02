const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Model = require('../app/src/main/assets/model.js');

const source = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/app.js'), 'utf8');

function launch(saved, authenticate, school = async () => null, sso) {
  const cache = sso?.cache || new Map();
  const operations = [];
  const frames = [];
  let nativeReady;
  const ready = new Promise(resolve => { nativeReady = resolve; });
  const snapshot = { hasSaved: saved, connected: false, user: saved ? 'fixture' : '' };
  if(sso)Object.assign(snapshot,{supportsSSO:true,platform:sso.platform,autoSSO:sso.autoSSO,signedOut:sso.signedOut,localWindowSSO:sso.localWindowSSO});
  const context = vm.createContext({
    Model, window: {}, frames, setInterval() {}, setTimeout:sso?.setTimeout??setTimeout,clearTimeout,
    localStorage: {
      getItem: key => cache.get(key) ?? null,
      setItem: (key, value) => cache.set(key, value),
      removeItem: key => cache.delete(key),
    },
    document: { querySelector() {}, addEventListener() {}, documentElement: { classList: { toggle() {} } } },
    Device: {
      invoke(id, op) {
        operations.push(op);
        Promise.resolve().then(() => {
          if (op === 'state') return sso?.state ? sso.state(snapshot) : snapshot;
          if (op === 'resumeLogin') return authenticate(snapshot);
          if (op === 'resumeAcademic') return school();
          if (op === 'resumeSSO') return sso.resume(snapshot);
          if (op === 'loginSSO') return sso.login(snapshot);
          if (op === 'logout') return true;
          if (op === 'ready') { nativeReady(); return true; }
          throw new Error('Unexpected native call: ' + op);
        }).then(value => context.window.reply(id, value), error => context.window.reply(id, null, error.message));
      },
    },
  });
  const run = command => vm.runInContext(command, context);
  run(source);
  run('render=()=>frames.push({connected:state.connected,restoring,page:current().page})');
  return { operations, frames, run, ready, cache };
}

test('an existing school window keeps the web login screen responsive and completes after a status check', async () => {
  const timers=[];
  let completed=false;
  const app=launch(false,()=>null,async()=>null,{
    platform:'web',localWindowSSO:true,
    setTimeout:fn=>timers.push(fn),
    resume:snapshot=>({...snapshot,ssoPending:'window'}),
    state:snapshot=>completed ? {...snapshot,ssoPending:'',connected:true,user:'42'} : snapshot,
  });
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.run('state.ssoPending'),'window');
  assert.equal(app.run('restoring'),false);
  completed=true;
  await timers.shift()();
  assert.equal(app.run('state.connected'),true);
  assert.equal(app.run('state.user'),'42');
  assert.equal(app.operations.filter(op=>op==='resumeSSO').length,1);
});

test('automatic login finishes before showing a saved account and opens the pending assignment', async () => {
  const app = launch(true, snapshot => ({ ...snapshot, connected: true }));
  app.run("window.incoming('assignment/1/2','')");
  await app.ready;
  await new Promise(setImmediate);
  assert.deepEqual(app.operations, ['state', 'resumeAcademic', 'resumeLogin', 'ready']);
  assert.equal(app.frames[0].connected, false);
  assert.equal(app.frames[0].restoring, true);
  assert.equal(app.frames.at(-1).page, 'assignment');
  assert.equal(app.frames.at(-1).connected, true);
});

test('a connection error keeps the guest view and saved credentials available for retry', async () => {
  let online = false;
  const app = launch(true, snapshot => {
    if (!online) throw new Error('网络超时');
    return { ...snapshot, connected: true };
  });
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.frames.at(-1).page, 'home');
  assert.equal(app.frames.at(-1).connected, false);
  assert.equal(app.run('state.hasSaved'), true);
  assert.match(app.run('loginError'), /重试/);
  online = true;
  await app.run('restoreLogin()');
  assert.equal(app.run('state.connected'), true);
  assert.deepEqual(app.operations, ['state', 'resumeAcademic', 'resumeLogin', 'ready', 'resumeLogin']);
});

test('an expired token opens the signed-out home and offers a replacement token', async () => {
  const app = launch(true, () => { throw new Error('密钥无效（HTTP 401）'); });
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.run('state.connected'), false);
  assert.match(app.run('loginError'), /已失效/);
  assert.deepEqual(app.operations, ['state', 'resumeAcademic', 'resumeLogin', 'ready']);
});

test('a fresh install enters the signed-out home without requesting Canvas data', async () => {
  const app = launch(false, () => { throw new Error('Unexpected profile request'); });
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.frames.at(-1).page, 'home');
  assert.equal(app.frames.at(-1).connected, false);
  assert.deepEqual(app.operations, ['state', 'resumeAcademic', 'ready']);
});

const response = {
  year: 2026, part: 3,
  term: { start: '2026-09-07', lessons: [{ kcmc: '示例课程' }] },
  grades: [{ kcmc: '示例课程', cj: '90' }],
};

test('a pending academic connection does not delay Canvas or the native ready signal', async () => {
  let finish;
  const app = launch(true, s => ({ ...s, connected: true }), () => new Promise(resolve => { finish = resolve; }));
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.run('state.connected'), true);
  assert.equal(app.run('resumingAcademic'), true);
  finish(null);
  await new Promise(setImmediate);
  assert.equal(app.run('resumingAcademic || academicActive'), false);
});

test('official data is usable under the saved account when Canvas validation fails', async () => {
  const app = launch(true, () => { throw Error('401'); }, () => response);
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.run('state.connected'), false);
  assert.equal(app.run('academicActive'), true);
  assert.equal(JSON.parse(app.cache.get('ufixtureterms'))['2026-3'].lessons[0].kcmc, '示例课程');
  assert.equal(JSON.parse(app.cache.get('ufixtureofficialGrades'))[0].cj, '90');
});

test('guest academic results stay in memory and disappear when a Canvas account is bound', async () => {
  const app = launch(false, null, () => response);
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.run("stored('officialGrades',[])[0].cj"), '90');
  assert.equal(app.run('academicActive'), true);
  assert.equal(app.cache.size, 0);
  app.run("apply({user:'another',connected:true,hasSaved:true})");
  assert.equal(app.run('academicActive'), false);
  assert.equal(app.run("stored('officialGrades',[]).length"), 0);
});

test('an old academic reply cannot populate a newly selected account', async () => {
  let finish;
  const app = launch(false, null, () => new Promise(resolve => { finish = resolve; }));
  await app.ready;
  app.run("apply({user:'another',connected:true,hasSaved:true})");
  finish(response);
  await new Promise(setImmediate);
  assert.equal(app.cache.size, 0);
  assert.equal(app.run('academicActive'), false);
});

const settle = () => new Promise(setImmediate);

test('unified startup verifies the campus session before accessing course or teaching data', async () => {
  let finish;
  const app=launch(false,null,async()=>response,{
    platform:'desktop',
    resume:snapshot=>new Promise(resolve=>{finish=()=>resolve({...snapshot,connected:true,user:'campus-A'});}),
    login:()=>{throw Error('unexpected interactive sign-in');}
  });
  await app.ready;
  assert.deepEqual(app.operations,['state','resumeSSO','ready']);
  assert.equal(app.frames.at(-1).restoring,true);
  assert.equal(app.frames.at(-1).connected,false);
  app.run("window.incoming('assignment/1/2','')");
  finish();await settle();
  assert.deepEqual(app.operations,['state','resumeSSO','ready','resumeAcademic']);
  assert.equal(app.frames.at(-1).page,'assignment');
  assert.equal(app.frames.at(-1).connected,true);
  assert.equal(app.run("stored('officialGrades',[])[0].cj"),'90');
});

test('web sign-in requires a click and cancelling does not open a second window', async () => {
  let clicks=0;
  const app=launch(false,null,async()=>null,{
    platform:'web',resume:s=>s,login:s=>++clicks===1?s:{...s,connected:true,user:'campus-A'}
  });
  await app.ready;await settle();
  assert.deepEqual(app.operations,['state','resumeSSO','ready']);
  await app.run('unifiedLogin(true)');
  assert.equal(app.frames.at(-1).connected,false);
  assert.match(app.run('loginError'),/再次/);
  await app.run('unifiedLogin(true)');
  assert.equal(clicks,2);assert.equal(app.frames.at(-1).connected,true);
});

test('Android and desktop open official sign-in once after a missing session', async () => {
  for(const platform of ['android','desktop']){
    const app=launch(false,null,async()=>null,{platform,resume:()=>{throw Error('会话已到期');},login:s=>s});
    await app.ready;await settle();
    assert.deepEqual(app.operations,['state','resumeSSO','ready','loginSSO']);
    assert.ok(app.frames.every(x=>!x.connected));
    assert.match(app.run('loginError'),/尚未完成/);
  }
});

test('logout suppresses silent and interactive restore across cold starts until a user signs in', async () => {
  const cache=new Map();
  const options={platform:'android',cache,resume:s=>({...s,user:'former',connected:true}),login:s=>({...s,user:'next',connected:true})};
  const first=launch(false,null,async()=>null,options);
  await first.ready;await settle();first.run('ask=async()=>true');
  await first.run('forgetAccount()');
  assert.equal(first.frames.at(-1).connected,false);
  assert.equal(cache.get('canvas-helper:sso-signed-out'),'1');
  const second=launch(false,null,async()=>null,options);await second.ready;await settle();
  assert.deepEqual(second.operations,['state','ready']);
  assert.ok(second.frames.every(x=>!x.connected));
  await second.run('unifiedLogin(true)');
  assert.equal(second.run('state.user'),'next');
  assert.equal(cache.has('canvas-helper:sso-signed-out'),false);
});

test('changing campus identities resets application and in-flight academic caches', async () => {
  let finish;
  const app=launch(false,null,()=>new Promise(r=>{finish=r;}),{
    platform:'desktop',resume:s=>({...s,user:'A',connected:true}),login:s=>s
  });
  await app.ready;await settle();
  app.run("courses=[{id:3,name:'A 课程'}];cache.set('courses/private','A');sharedFiles=[{name:'A 文档'}];stack.push({page:'assignment',a:1,c:3});apply({user:'B',connected:true})");
  finish(response);await settle();
  assert.equal(app.run("state.platform"),'desktop');
  assert.equal(app.run("current().page"),'home');
  assert.equal(app.run("courses.length+sharedFiles.length+cache.size"),0);
  assert.equal(app.run("stored('officialGrades',[]).length"),0);
});

test('native logout marker keeps a fresh WebView signed out after its website data was cleared', async () => {
  const app=launch(true,null,async()=>{throw Error('unexpected teaching access');},{
    platform:'android',signedOut:true,resume:()=>{throw Error('unexpected silent restore');},login:s=>s
  });
  await app.ready;await settle();
  assert.deepEqual(app.operations,['state','ready']);
  assert.equal(app.frames.at(-1).connected,false);
});
