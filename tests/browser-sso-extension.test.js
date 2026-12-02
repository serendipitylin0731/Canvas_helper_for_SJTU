const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const ext=path.join(__dirname,'../web/portal-extension');
const helper='http://localhost:8765/',canvas='https://oc.sjtu.edu.cn/',school='https://i.sjtu.edu.cn/';
function storage(){
  const map=new Map();return {
    get:async k=>k===null?Object.fromEntries(map):{[k]:map.get(k)},
    set:async rows=>{for(const [k,v] of Object.entries(rows))map.set(k,structuredClone(v));},
    remove:async k=>map.delete(k),
  };
}
function worker(){
  let receive,tab=10,officialUser='371';const tabs=new Map(),session=storage(),local=storage();
  const focused=[];
  const chrome={storage:{session,local},windows:{update:async(id,opts)=>{if(opts.focused)focused.push(id);}},runtime:{id:'fixture',onMessage:{addListener:f=>receive=f}},
    tabs:{onRemoved:{addListener(){}},create:async opts=>{const id=++tab;tabs.set(id,{id,windowId:2,...opts});return tabs.get(id);},
      update:async(id,opts)=>Object.assign(tabs.get(id)||{id,windowId:2},opts),get:async id=>tabs.get(id),remove:async id=>tabs.delete(id),
      sendMessage:async(id,msg)=>{if(msg.op==='canvasRead'){return msg.owner===officialUser?{value:msg.kind==='identity'?{user:officialUser}:['school-data']}:{error:'官方页面已切换账号'};}return false;}}};
  const env=vm.createContext({chrome,crypto:webcrypto,URL});
  env.importScripts=name=>vm.runInContext(fs.readFileSync(path.join(ext,name),'utf8'),env);
  vm.runInContext(fs.readFileSync(path.join(ext,'worker.js'),'utf8'),env);
  const post=(tab,url,side,op,args)=>new Promise((resolve,reject)=>receive({side,op,...args},{id:'fixture',frameId:0,tab:{id:tab,windowId:7},url},r=>r.error?reject(Error(r.error)):resolve(r.value)));
  return {tabs,session,local,focused,post,helper:(op,owner='',args={},tab=1)=>post(tab,helper,'helper',op,{owner,args}),setUser:id=>officialUser=id};
}
test('only approved loopback origins can use the page connector and school extension', async () => {
  const allowed = [8765, 13333].flatMap(port =>
    ['localhost', '127.0.0.1'].map(host => 'http://' + host + ':' + port));
  const rejected = ['http://localhost:13334', 'http://127.0.0.1:8766', 'http://example.org:13333'];
  const manifest = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
  const helperScript = manifest.content_scripts.find(script => script.js.includes('helper.js'));
  assert.deepEqual([...helperScript.include_globs].sort(), allowed.map(origin => origin + '/*').sort());

  const w = worker();
  for (const origin of [...allowed, ...rejected]) {
    const listeners = [];
    const window = {
      addEventListener(event, listener) { if (event === 'message') listeners.push(listener); },
      postMessage(data, target) {
        assert.equal(target, origin);
        for (const listener of listeners) listener({source: window, origin, data});
      },
    };
    window.top = window;
    const env = {window, location: new URL(origin), crypto: webcrypto, chrome: {runtime: {id: 'fixture'}},
      setTimeout, clearTimeout};
    vm.runInNewContext(fs.readFileSync(path.join(ext, 'helper.js'), 'utf8'), env);
    assert.equal(listeners.length, allowed.includes(origin) ? 1 : 0, origin);
    vm.runInNewContext(fs.readFileSync(path.join(ext, '../portal-connector.js'), 'utf8'), env);
    assert.equal(await window.SchoolConnector.supportsSSO(), allowed.includes(origin), origin);
    const canvasProbe = () => w.post(1, origin + '/', 'helper', 'canvasBegin', {owner: '', args: {interactive: false}});
    const teachingProbe = () => w.post(1, origin + '/', 'helper', 'academicSession', {owner: '371'});
    if (allowed.includes(origin)) {
      assert.equal(await canvasProbe(), null, origin);
      assert.equal(await teachingProbe(), false, origin);
    } else {
      await assert.rejects(canvasProbe);
      await assert.rejects(teachingProbe);
    }
  }
});
test('local helper reuses approved Canvas identity and pairs the matching student on the teaching portal',async()=>{
  const w=worker(),fp='b'.repeat(64);
  assert.equal(await w.helper('canvasBegin','',{interactive:false}),null);
  const grant=await w.helper('canvasBegin','',{interactive:true});
  const ct=[...w.tabs.values()].find(t=>t.url===canvas+'login/openid_connect');assert.ok(ct?.active);
  assert.equal(ct.windowId,7);
  assert.equal(ct.openerTabId,1);
  assert.deepEqual(w.focused,[7]);
  assert.equal((await w.helper('canvasBegin','',{interactive:false})).flow,grant.flow);
  assert.deepEqual(w.focused,[7]);
  assert.equal((await w.helper('canvasBegin','',{interactive:true})).flow,grant.flow);
  assert.deepEqual(w.focused,[7,7]);
  assert.equal(w.tabs.size,1);
  assert.equal((await w.post(ct.id,canvas,'canvas','pending',{})).flow,grant.flow);
  await assert.rejects(w.post(ct.id,'https://jaccount.sjtu.edu.cn/','canvas','grant',{flow:grant.flow,who:{user:'371',fingerprint:fp}}));
  await w.post(ct.id,canvas,'canvas','grant',{flow:grant.flow,who:{user:'371',fingerprint:fp}});
  assert.equal((await w.helper('canvasPoll','',{flow:grant.flow})).user,'371');
  const at=[...w.tabs.values()].find(t=>t.url===school+'jaccountlogin');assert.ok(at);
  const pair=await w.post(at.id,school,'school','pending',{});
  assert.equal(pair.expected,fp);
  await assert.rejects(w.post(at.id,school,'school','grant',{flow:pair.flow,fingerprint:'a'.repeat(64)}),/不一致/);
  assert.ok(await w.post(at.id,school,'school','grant',{flow:pair.flow,fingerprint:fp}));
  assert.equal((await w.helper('canvasBegin','',{interactive:false})).user,'371');
  assert.deepEqual(await w.helper('canvasRead','371',{kind:'api',value:{path:'courses'}}),['school-data']);
  await assert.rejects(w.helper('canvasRead','78',{kind:'api',value:{path:'courses'}}));
  w.setUser('456');await assert.rejects(w.helper('canvasRead','371',{kind:'api',value:{path:'courses'}}));
  await w.helper('canvasDisconnect','371');
  assert.equal(await w.helper('canvasBegin','',{interactive:false}),null);
});
function official(){
  let listener,nonce=0,now='371';const requests=[];
  const runtime={id:'fixture',sendMessage:async()=>({value:null}),onMessage:{addListener:fn=>listener=fn}};
  const window={cookieStore:{get:async key=>{assert.equal(key,'_csrf_token');nonce++;return {value:'csrf-only'};}}};window.top=window;
  const env={window,location:new URL(canvas),URL,chrome:{runtime},crypto:webcrypto,TextEncoder,document:{querySelector:()=>null},fetch:async(uri,opts)=>{
    const u=new URL(uri);requests.push({u,opts});assert.equal(u.origin,new URL(canvas).origin);assert.equal(opts.credentials,'same-origin');
    let data=u.pathname.endsWith('/profile')?{id:now,login_id:'01234567'}:
      u.pathname.endsWith('/assignments/3')?{submission_types:['online_upload'],allowed_extensions:['txt']}:
      u.pathname.endsWith('/submissions')?{id:4}: [{id:12}];
    return {ok:true,text:async()=>'while(1);'+JSON.stringify(data),headers:{get:()=>null}};
  }};
  vm.runInNewContext(fs.readFileSync(path.join(ext,'canvas.js'),'utf8'),env);
  const read=(kind,args)=>new Promise((resolve,reject)=>listener({op:'canvasRead',kind,owner:'371',args},{id:'fixture'},v=>v.error?reject(Error(v.error)):resolve(v.value)));
  return {read,requests,nonce:()=>nonce,change:()=>now='888'};
}
test('official Canvas requests use the existing origin session and anti-CSRF nonce for a confirmed submission',async()=>{
  const o=official();
  assert.equal((await o.read('api',{path:'courses',list:true}))[0].id,12);assert.equal(o.nonce(),0);
  await assert.rejects(o.read('api',{path:'accounts/1/users'}));
  await assert.rejects(o.read('ticket',{course:2,assignment:3,file:{name:'x.exe',size:3,content_type:'application/octet-stream'}}));
  assert.equal((await o.read('submit',{course:2,assignment:3,ids:[51]})).id,4);
  const post=o.requests.find(r=>r.opts.method==='POST');assert.equal(post.opts.headers['X-CSRF-Token'],'csrf-only');assert.deepEqual(JSON.parse(post.opts.body).submission.file_ids,[51]);assert.equal(o.nonce(),1);
  o.change();await assert.rejects(o.read('api',{path:'courses',list:true}),/切换/);
});
