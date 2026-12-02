const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname,'../app/src/main/assets/academic-query.js'),'utf8');
async function request(response, origin='https://i.sjtu.edu.cn',field='items') {
  const window={},calls=[];
  const run=vm.runInNewContext('Array.prototype.filter=function(){return []};\n'+script,{location:{origin},window,setTimeout,clearTimeout,AbortController,
    fetch:async(path,options)=>{calls.push({path,options});if(response instanceof Error)throw response;return response;}});
  const started=run('fixture','/official','xnm=',field);
  await new Promise(resolve=>setImmediate(resolve));
  return {started,calls,result:window.fixture};
}
const reply=(raw,status=200,headers={})=>({ok:status===200,status,headers:{get:k=>headers[k]},text:async()=>raw});

test('Android reads personal queries on the portal origin and returns only academic fields',async()=>{
  const {calls,result}=await request(reply(JSON.stringify({items:[{xh:'123',kcmc:'A',jd:0,xf:2,other:'private'}],totalPage:1})));
  assert.equal(calls.length,1);assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.redirect,'manual');
  assert.deepEqual({...result.data.items[0]},{xh:'123',kcmc:'A',jd:0,xf:2});
  const term=await request(reply('{"kbList":[],"xsxx":{"XH":"123","other":"ignored"}}'),undefined,'kbList');
  assert.equal(term.result.data.xsxx.XH,'123');assert.equal(term.result.data.xsxx.other,undefined);
  const other=await request(reply('{}'),'https://jaccount.sjtu.edu.cn');
  assert.equal(other.started,false);assert.equal(other.calls.length,0);
});
test('Android distinguishes redirects, expired login, HTTP errors, HTML, malformed data and network failures',async()=>{
  for(const [response,expected] of [[reply('',901),'login'],[reply('',200,{sessionstatus:'timeout'}),'login'],
    [{type:'opaqueredirect',status:0},'login'],[reply('<html>/jaccountlogin'),'login'],[reply('',403),'http'],
    [reply('<html>维护中'),'html'],[reply('broken'),'json'],[reply('{"kbList":[]}'),'schema'],
    [new Error('unavailable'),'network'],[Object.assign(new Error(),{name:'AbortError'}),'timeout']]){
    assert.equal((await request(response)).result.error,expected);
  }
});
