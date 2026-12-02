const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source=fs.readFileSync(require.resolve('../web/direct-school.js'),'utf8');
const canvas='https://oc.sjtu.edu.cn', teaching='https://i.sjtu.edu.cn';

function setup(school) {
  const calls=[];
  const env={window:{}, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, Model:{dateKey:()=>'2026-12-02'},
    async fetch(raw,options) {
      const url=new URL(raw);
      calls.push(url);
      assert.equal(options.credentials,'include');
      assert.equal(options.mode,'cors');
      assert.equal(options.referrerPolicy,'no-referrer');
      assert([canvas,teaching].includes(url.origin));
      return school(url,options);
    }};
  vm.runInNewContext(source,env);
  return {client:env.window.DirectSchool,calls};
}
const json=(data,headers)=>new Response(JSON.stringify(data),{headers});

test('an unreadable Canvas response leaves an independently verified teaching session usable',async()=>{
  const {client}=setup(url=>{
    if(url.origin===canvas)throw new TypeError('Failed to fetch');
    if(url.pathname.includes('cjcx'))return json({items:[{kcmc:'数学',cj:96}],totalPage:1});
    return json({xsxx:{xh:'12345'},kbList:[]});
  });
  const state=await client.check(['canvas','academic']);
  assert.equal(state.connected,false);
  assert.equal(state.canvasStatus,'unreadable');
  assert.equal(state.academicStatus,'ready');
  assert.equal((await client.perform('scores',{}))[0].cj,96);
  client.logout();
  await assert.rejects(client.perform('scores',{}));
});
test('Canvas reads every exposed page and never forwards an external next link', async()=>{
  let bad=false;
  const {client,calls}=setup(url=>{
    if(url.pathname.endsWith('/profile'))return json({id:11,login_id:'12345'});
    if(url.searchParams.has('page'))return json([{id:2}]);
    return json([{id:1}],{Link:'<'+(bad?'https://foreign.example':canvas)+'/api/v1/courses?page=2>; rel="next"'});
  });
  assert.equal((await client.check(['canvas'])).connected,true);
  assert.deepEqual(Array.from(await client.perform('api',{path:'courses',list:true}),c=>c.id),[1,2]);
  bad=true;
  await assert.rejects(client.perform('api',{path:'courses',list:true}),/分页地址/);
  assert(calls.every(url=>url.origin===canvas));
});
test('a readable 401 is distinct from blocked CORS and separate school identities cannot be combined',async()=>{
  let login=false;
  const {client,calls}=setup(url=>url.origin===teaching?json({xsxx:{xh:'12345'},kbList:[]}):
    login?json({id:2,login_id:'98765'}):new Response(null,{status:401}));
  assert.equal((await client.check(['canvas'])).canvasStatus,'login');
  login=true;
  assert.equal((await client.check(['canvas','academic'])).academicStatus,'mismatch');
  await assert.rejects(client.perform('scores',{}),/核对/);
  assert(!calls.some(url=>url.pathname.includes('cjcx')));
});
