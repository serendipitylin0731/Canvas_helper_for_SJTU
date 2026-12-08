const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Model = require('../app/src/main/assets/model.js');

const source = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/app.js'), 'utf8');

// Exercise the WebView's sync flow with an in-memory student account and school responses.
function student(request, listCourses = async () => ({ courses: [] })) {
  const values = new Map();
  const context = vm.createContext({
    Model, window: {}, document: { querySelector: () => null, addEventListener() {} }, setInterval() {},
    Device: { invoke() {} }, request, listCourses,
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });
  const run = code => vm.runInContext(code, context);
  run(source);
  run("state={user:'fixture',connected:true};call=request;allCourses=listCourses;render=()=>{};toast=()=>{}");
  return { run, read: key => JSON.parse(values.get('ufixture' + key) ?? 'null') };
}

test('a canceled school sign-in can be reopened from grades and returns official results', async () => {
  const calls = [];
  const grades = [{ kcmc: '示例', cj: '90', xnm: '2025', xqm: '12' }];
  let signedIn = false;
  const app = student(async (operation, args) => {
    calls.push([operation, args?.kind]);
    if (operation === 'academicSession') return false;
    if (operation === 'academicLogin') return signedIn;
    if (operation === 'scores') return grades;
    throw Error(operation);
  });
  await app.run("syncPortal('schedule')");
  assert.equal(app.run('syncing'), false);
  assert.equal(app.read('scheduleAt'), null);
  signedIn = true;
  await app.run("syncPortal('grades')");
  assert.deepEqual(calls, [
    ['academicSession', 'schedule'], ['academicLogin', 'schedule'],
    ['academicSession', 'grades'], ['academicLogin', 'grades'], ['scores', undefined],
  ]);
  assert.deepEqual(app.read('officialGrades'), grades);
});

test('a failed official grade refresh preserves the last successful results', async () => {
  let offline = false;
  const grades = [{ kcmc: '示例', cj: '合格' }];
  const app = student(async operation => {
    if (operation === 'academicSession') return true;
    if (operation === 'scores' && !offline) return grades;
    throw Error('学校连接中断');
  });
  await app.run("syncPortal('grades')");
  const lastSync = app.read('gradesAt');
  offline = true;
  await app.run("syncPortal('grades')");
  assert.equal(app.run('syncing'), false);
  assert.match(app.run('syncError'), /学校连接中断/);
  assert.equal(app.read('gradesAt'), lastSync);
  assert.deepEqual(app.read('officialGrades'), grades);
});

test('this term is saved and displayed while the historical grade query is still pending', async () => {
  const requests = [];
  let releaseGrades, enteredGrades;
  const pendingGrades = new Promise(resolve => { releaseGrades = resolve; });
  const requestedGrades = new Promise(resolve => { enteredGrades = resolve; });
  const lesson = { kcmc: '示例课程' };
  const app = student(async (operation, args) => {
    if (operation === 'academicSession') return true;
    if (operation === 'lessons') {
      requests.push(args.year + '-' + args.part);
      return { lessons: [lesson], start: '' };
    }
    if (operation === 'scores') {
      enteredGrades();
      return pendingGrades;
    }
    throw Error(operation);
  });
  app.run('let painted=0;academicViews.push(()=>{painted++})');
  const sync = app.run("syncPortal('schedule')");
  await requestedGrades;
  assert.equal(requests.length, 1);
  assert.deepEqual(app.read('terms')[requests[0]].lessons, [lesson]);
  assert.ok(app.run('painted') > 0);
  releaseGrades([]);
  await sync;
  assert.equal(new Set(requests).size, requests.length);
  assert.equal(app.run('syncError'), '');
});

test('a refresh that loses its view cannot overwrite the current account’s cached school term',async()=>{
  let finish;
  const lesson={kcmc:'原课程'};
  const app=student(async(op,args)=>{
    assert.equal(op,'lessons');
    assert.deepEqual([args.year,args.part,args.live],[2026,3,true]);
    return new Promise(resolve=>{finish=resolve;});
  });
  app.run("save('terms',{'2026-3':{lessons:[{kcmc:'原课程'}]}}); let visible=true");
  const pending=app.run("readSchoolTerms(['2026-3'],()=>visible)");
  app.run('visible=false');
  finish({lessons:[]});await pending;
  assert.deepEqual(app.read('terms')['2026-3'].lessons,[lesson]);
});

test('refresh reports content changes, retains failed sources, and ignores completed reads after navigation',async()=>{
  const app=student(async()=>null);
  app.run(`const notices=[];toast=msg=>notices.push(msg);
    const control={disabled:false,isConnected:true,setAttribute(){},removeAttribute(){}};
    let changed=false,fail=false,finish;
    pageReaders=[async()=>changed,async()=>{if(fail)throw Error('教务超时');return false;}];
  `);
  await app.run('refreshPage(control)');
  assert.equal(app.run('notices.at(-1)'),'已经是最新版');
  app.run('changed=true');
  await app.run('refreshPage(control)');
  assert.equal(app.run('notices.at(-1)'),'更新完成');
  app.run('fail=true');
  await app.run('refreshPage(control)');
  assert.match(app.run('notices.at(-1)'),/部分内容已更新.*教务超时/);
  app.run("pageReaders=[async store=>{store.set('outdated',Promise.resolve(1));return new Promise(resolve=>{finish=resolve;});}]");
  const pending=app.run('refreshPage(control)');
  assert.equal(app.run('control.disabled'),true);
  app.run('version++;finish(true)');
  await pending;
  assert.equal(app.run("cache.has('outdated')"),false);
  assert.equal(app.run('notices.length'),3);
});

function agenda(app, platform) {
  app.run(`state.platform='${platform}';
    el=()=>({isConnected:true,append(){}});
    button=()=>({});calendarControls(el(),'2026-12-02');
    let visible=true;const active=()=>visible;
    const fresh=new Map();fresh.imports=new Map();fresh.recoveries=[];
  `);
}

test('refresh joins an automatic calendar read and handles both expired school sessions one at a time', async()=>{
  let rejectCalendar, finishLogin;
  const calls=[];
  const app=student(async op=>{
    calls.push(op);
    if(op==='campusEvents')return new Promise((_,reject)=>{rejectCalendar=reject;});
    if(op==='academicLogin')return new Promise(resolve=>{finishLogin=resolve;});
    if(op==='campusConnect')return [];
    if(op==='lessons'){
      if(!calls.includes('academicLogin'))throw Error('请先连接当前账号的教务会话');
      return {lessons:[{kcmc:'课程'}]};
    }
    throw Error(op);
  });
  agenda(app,'android');
  app.run("schoolReader(async(active,live)=>{await readSchoolTerms(['2026-3'],active,live);return true;})");
  app.run("const refreshControl={disabled:false,isConnected:true,setAttribute(){},removeAttribute(){}}");
  const refresh=app.run('refreshPage(refreshControl)');
  await new Promise(setImmediate);
  assert.deepEqual(calls,['campusEvents','lessons']);
  rejectCalendar(Error('交我办日历需要重新登录'));
  await new Promise(setImmediate);
  assert.deepEqual(calls,['campusEvents','lessons','academicLogin']);
  finishLogin(true);await refresh;
  assert.deepEqual(calls,['campusEvents','lessons','academicLogin','lessons','campusConnect']);
  assert.equal(calls.filter(x=>x==='campusEvents').length,1);
  assert.equal(calls.filter(x=>x==='campusConnect').length,1);
  assert.equal(app.read('terms')['2026-3'].lessons[0].kcmc,'课程');
});

test('browser refresh offers both optional imports without prompting and applies the selected source',async()=>{
  let imports=0;const calls=[];
  const app=student(async op=>{
    calls.push(op);
    if(op==='academicImportOnly')return true;
    if(op==='academicLogin'){imports++;return true;}
    if(op==='lessons'){
      if(!imports)throw Error('请先导入教务数据');
      return {lessons:[{kcmc:'导入课程'}]};
    }
    throw Error(op);
  });
  agenda(app,'web');
  app.run("schoolReader(async(active,live)=>{await readSchoolTerms(['2026-3'],active,live);return true;})");
  await app.run('Promise.all(pageReaders.map(read=>read(fresh,active)))');
  assert.deepEqual([...app.run('fresh.imports.keys()')],['交我办日程','教务课表与考试']);
  assert.deepEqual(calls,['academicImportOnly','lessons']);
  await app.run("fresh.imports.get('教务课表与考试')()");
  assert.equal(imports,1);
  assert.equal(app.read('terms')['2026-3'].lessons[0].kcmc,'导入课程');
});

test('exam refresh keeps the cached schedule on failure and ignores results after the account changes',async()=>{
  let fail=true, complete;
  const app=student(async(op,args)=>{
    assert.equal(op,'exams');
    assert.deepEqual({...args},{year:2026,part:3,live:true});
    if(fail)throw Error('学校服务暂时无法访问');
    return new Promise(resolve=>{complete=resolve;});
  });
  app.run("save('schoolExams',{'2026-3':[{title:'已有考试'}]})");
  await assert.rejects(app.run("readSchoolExams(['2026-3'],()=>true)"),/学校服务/);
  assert.equal(app.read('schoolExams')['2026-3'][0].title,'已有考试');
  fail=false;
  const pending=app.run("readSchoolExams(['2026-3'],()=>state.user==='fixture')");
  app.run("state={user:'different'}");
  complete([{kcmc:'其他考试',kssj:'2026-12-08(08:00-10:00)'}]);
  await pending;
  assert.equal(app.run("stored('schoolExams',null)"),null);
  assert.equal(app.read('schoolExams')['2026-3'][0].title,'已有考试');
});

test('offline timetable and canceled sign-in retain the last successful snapshot',async()=>{
  let message='网络连接中断',logins=0;
  const app=student(async op=>{
    if(op==='lessons')throw Error(message);
    if(op==='academicLogin'){logins++;return false;}
    throw Error(op);
  });
  app.run("save('terms',{'2026-3':{lessons:[{kcmc:'上次的课'}]}});schoolReader((active,live)=>readSchoolTerms(['2026-3'],active,live))");
  await assert.rejects(app.run('pageReaders[0](new Map(),()=>true)'),/网络连接中断/);
  assert.equal(logins,0);message='请重新登录教学信息服务网';
  app.run('const refresh=new Map();refresh.recoveries=[]');
  assert.equal(await app.run('pageReaders[0](refresh,()=>true)'),false);
  await assert.rejects(app.run('refresh.recoveries[0]()'),/已取消教务登录/);
  assert.equal(logins,1);assert.equal(app.read('terms')['2026-3'].lessons[0].kcmc,'上次的课');
});

test('grades authentication waits for an earlier page’s silent calendar window without refreshing that calendar',async()=>{
  let finishCalendar,authenticated=false;
  const calls=[];
  const app=student(async op=>{
    calls.push(op);
    if(op==='campusEvents')return new Promise(resolve=>{finishCalendar=()=>resolve([]);});
    if(op==='academicLogin'){authenticated=true;return true;}
    if(op==='scores'&&authenticated)return [];
    throw Error('请重新登录教学信息服务网');
  });
  agenda(app,'desktop');
  app.run("version++;pageReaders=[];schoolReader(()=>call('scores'),'grades');const refreshControl={disabled:false,isConnected:true,setAttribute(){},removeAttribute(){}}");
  const refresh=app.run('refreshPage(refreshControl)');
  await new Promise(setImmediate);
  assert.deepEqual(calls,['campusEvents','scores']);
  finishCalendar();await refresh;
  assert.deepEqual(calls,['campusEvents','scores','academicLogin','scores']);
});
