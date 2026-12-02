const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

function fixture() {
  const rows = new Map();
  let receive, closed, nextTab=15, student='a'.repeat(64), reads=0;
  const chrome = {
    runtime:{id:'test-extension',onMessage:{addListener(fn){receive=fn;}}},
    windows:{async update(){}},
    storage:{session:{
      async get(key){return key===null?Object.fromEntries(rows):{[key]:rows.get(key)};},
      async set(items){for(const [k,v] of Object.entries(items))rows.set(k,structuredClone(v));},
      async remove(key){rows.delete(key);}
    }},
    tabs:{
      onRemoved:{addListener(fn){closed=fn;}},
      async create(){return {id:++nextTab,windowId:1};},
      async get(id){return {id,windowId:1};},async update(id){return {id,windowId:1};},
      async sendMessage(tab,m) {
        if(m.op==='prompt')return true;
        reads++;
        return m.fingerprint===student ? {value:m.kind==='scores'?[{cj:'93'}]:true} : {changed:true};
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/portal-extension/worker.js'),'utf8'),{chrome,crypto:webcrypto,URL});
  function post(tab,url,message) {
    return new Promise((resolve,reject)=>receive(message,{tab:{id:tab},frameId:0,url,id:chrome.runtime.id},r=>{
      if (r.error) reject(Error(r.error)); else resolve(r.value);
    }));
  }
  return {
    helper:(tab,op,owner='student',args={})=>post(tab,'http://localhost:8765/',{side:'helper',op,owner,args}),
    school:(tab,msg)=>post(tab,'https://i.sjtu.edu.cn/xtgl/index_initMenu.html',{side:'school',...msg}),
    post,get portal(){return nextTab;},get student(){return student;},get reads(){return reads;},
    changeStudent(){student='b'.repeat(64);},closed:tab=>closed(tab)
  };
}

test('teaching portal extension isolates consent by tab, local account and school account', async () => {
  const f=fixture();
  const ticket=await f.helper(1,'begin');
  const portal=f.portal;
  assert.equal(await f.helper(1,'academicSession'),false);
  assert.equal(f.reads,0);
  assert.equal((await f.school(portal,{op:'pending'})).flow,ticket.flow);
  assert.equal(await f.school(55,{op:'grant',flow:ticket.flow,fingerprint:f.student}),null);
  await f.school(portal,{op:'grant',flow:ticket.flow,fingerprint:f.student});
  assert.equal((await f.helper(1,'scores'))[0].cj,'93');
  assert.equal(await f.helper(2,'academicSession'),false);
  assert.equal(await f.helper(1,'academicSession','different'),false);
  await assert.rejects(f.post(1,'http://localhost:1234/',{side:'helper',op:'scores',owner:'student'}));
  f.changeStudent();assert.equal(await f.helper(1,'academicSession'),false);
  assert.equal(await f.helper(1,'resumeAcademic'),null);
  const next=await f.helper(1,'begin');
  await f.school(f.portal,{op:'grant',flow:next.flow,fingerprint:f.student});
  await f.closed(f.portal);assert.equal(await f.helper(1,'academicSession'),false);
});
