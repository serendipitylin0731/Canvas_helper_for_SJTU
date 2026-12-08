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
    document: { querySelector() {}, querySelectorAll(){return [];}, addEventListener() {}, documentElement: { classList: { toggle() {} } } },
    Device: {
      invoke(id, op, args) {
        operations.push(op);
        Promise.resolve().then(() => {
          if (op === 'state') return sso?.state ? sso.state(snapshot) : snapshot;

          if (op === 'resumeAcademic') return school(JSON.parse(args));
          if (op === 'checkSchools') return sso.check(JSON.parse(args).sources);
          if (op === 'resumeSSO') return (sso?.resume || authenticate || (s => s))(snapshot);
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
  assert.deepEqual(app.operations, ['state', 'resumeSSO', 'ready', 'resumeAcademic']);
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
  assert.match(app.run('loginError'), /网络超时/);
  online = true;
  await app.run('unifiedLogin(false)');
  assert.equal(app.run('state.connected'), true);
  assert.deepEqual(app.operations, ['state', 'resumeSSO', 'ready', 'resumeSSO', 'resumeAcademic']);
});

test('unconfigured hosted browsers never prompt for a personal token or start a doomed redirect', async () => {
  const app = launch(false, null, async () => null, {
    platform:'web', state:s=>({...s,hostedSSOUnavailable:true})
  });
  await app.ready;
  assert.equal(app.frames.at(-1).connected,false);
  assert.deepEqual(app.operations,['state','ready']);
});

test('a fresh install enters the signed-out home without requesting Canvas data', async () => {
  const app = launch(false, s => s);
  await app.ready;
  await new Promise(setImmediate);
  assert.equal(app.frames.at(-1).page, 'home');
  assert.equal(app.frames.at(-1).connected, false);
  assert.deepEqual(app.operations, ['state', 'resumeSSO', 'ready']);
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
  finish(response);
  await new Promise(setImmediate);
  assert.equal(app.run('resumingAcademic'), false);
  assert.equal(app.run('academicActive'), true);
});

test('startup retries the teaching portal once after null or a transient error, retaining the previous schedule',async()=>{
  const tick=()=>new Promise(setImmediate);
  for(const first of [null, Error('教务首页网络错误')]){
    const timers=[],rounds=[];
    const cache=new Map([['ufixtureterms',JSON.stringify({'2025-3':{lessons:[{kcmc:'已有课程'}]}})]]);
    const app=launch(true,s=>({...s,connected:true}),args=>{
      rounds.push(args);
      if(args.round===2)return response;
      if(first instanceof Error)throw first;
      return first;
    },{platform:'android',cache,setTimeout:(fn,ms)=>{assert.equal(ms,1200);timers.push(fn);}});
    await app.ready;await tick();
    assert.equal(rounds.length,1);
    assert.equal(app.run("stored('terms',{})['2025-3'].lessons.length"),1);
    assert.equal(app.frames.at(-1).connected,true);
    timers.shift()();await tick();
    assert.deepEqual(rounds.map(x=>x.round),[1,2]);
    assert.equal(rounds[0].attempt,rounds[1].attempt);
    assert.equal(app.run("stored('terms',{})['2026-3'].lessons[0].kcmc"),'示例课程');
    assert.equal(app.run('academicActive && !resumingAcademic'),true);
    assert.deepEqual(app.operations,['state','resumeSSO','ready','resumeAcademic','resumeAcademic','exams']);
  }
});

test('empty authenticated timetables, mismatched identities and two failed rounds end automatic restoration',async()=>{
  for(const [first,expected] of [[{year:2026,part:3,term:{lessons:[]}},1],[{retryable:false},1],[null,2]]){
    let attempts=0;
    const timers=[];
    const app=launch(true,s=>({...s,connected:true}),()=>{attempts++;return first;},
      {platform:'desktop',setTimeout:f=>timers.push(f)});
    await app.ready;await new Promise(setImmediate);
    if(timers.length){timers.shift()();await new Promise(setImmediate);}
    assert.equal(attempts,expected);assert.equal(timers.length,0);
    assert.equal(app.run('resumingAcademic'),false);
  }
});

test('an account switch, manual refresh or logout cancels the second teaching round',async()=>{
  for(const command of [
    "apply({...state,user:'B'})",
    "pageReaders=[];schoolReader(async()=>false);pageReaders[0]({},()=>true)",
    "ask=async()=>true;forgetAccount()",
  ]){
    const timers=[];
    const app=launch(true,s=>({...s,connected:true}),()=>null,{platform:'android',setTimeout:f=>timers.push(f)});
    await app.ready;await new Promise(setImmediate);
    assert.equal(timers.length,1);
    await app.run(command);
    timers.shift()();await new Promise(setImmediate);
    assert.equal(app.operations.filter(op=>op==='resumeAcademic').length,1);
    assert.equal(app.run('academicActive||resumingAcademic'),false);
  }
});

test('direct browser startup rechecks only teaching after a transient failure',async()=>{
  const checks=[],timers=[];
  const state={browserDirect:true,platform:'web',connected:true,user:'fixture',canvasStatus:'ready'};
  const app=launch(false,null,()=>response,{
    platform:'web',setTimeout:f=>timers.push(f),state:()=>({...state,academicStatus:'idle'}),
    check:sources=>{checks.push(sources);return {...state,academicStatus:checks.length===2?'ready':'unreadable'};}
  });
  await app.ready;await new Promise(setImmediate);
  assert.equal(app.run('state.connected'),true);
  timers.shift()();await new Promise(setImmediate);
  assert.deepEqual(checks,[['canvas','academic'],['academic']]);
  assert.equal(app.operations.filter(op=>op==='resumeAcademic').length,1);
});

test('guest and expired school sessions cannot restore another student’s grades', async () => {
  for (const saved of [true, false]) {
    const app = launch(saved, () => { throw Error('学校会话过期'); }, () => response);
    await app.ready;
    await new Promise(setImmediate);
    assert.equal(app.run('state.connected'), false);
    assert.equal(app.run('academicActive'), false);
    assert.equal(app.cache.size, 0);
    assert.ok(!app.operations.includes('resumeAcademic'));
  }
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
  assert.deepEqual(app.operations,['state','resumeSSO','ready','resumeAcademic','exams']);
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
