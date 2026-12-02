const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const code = fs.readFileSync(path.join(__dirname,'../web/bridge.js'),'utf8');
const authUrl = 'https://oc.sjtu.edu.cn/login/oauth2/auth?state=fixture';
const connected = {user:'27',connected:true,hasSaved:true};
const disconnected = {user:'',connected:false,hasSaved:false};

function storage() {
  const values = new Map();
  return {
    getItem:key=>values.get(key)??null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key)
  };
}

function browser({local=true, extension=false, native=false, oauth=false, login, resume}={}) {
  const events=[], localStorage=storage();
  const replies=new Map();
  let seq=0;
  const capabilities={localWindowSSO:native,oauthAvailable:oauth};
  const location=new URL(local?'http://127.0.0.1:13333/':'https://helper.example/');
  location.assign=url=>events.push(['assign',url]);
  const window={
    SchoolConnector:{
      localOrigin:local,
      async supportsSSO(){events.push(['probe']);return extension;},
      async connectCanvas(interactive){events.push(['extension',interactive]);return '27';},
      async available(){return extension;}
    },
    open(){throw Error('School authentication should navigate the active tab');},
    reply(id,value,error){const cb=replies.get(id);replies.delete(id);if(error)cb.reject(Error(error));else cb.resolve(value);},
  };
  const document={querySelector:()=>null,addEventListener(){}};
  const context={
    document,window,location,localStorage,navigator:{},URL,crypto:webcrypto,AbortController,
    setTimeout,clearTimeout,setInterval,clearInterval,matchMedia:()=>({addEventListener(){}}),
    async fetch(url){
      const op=url.slice('/api/device/'.length);
      events.push(['rpc',op]);
      let value;
      if(op==='state')value={...disconnected,...capabilities};
      else if(op==='loginSSO')value=login?await login():{...connected,...capabilities,authMode:'localWindow'};
      else if(op==='resumeSSO')value=resume?await resume():disconnected;
      else if(op==='webSSOBind')value={...connected,...capabilities};
      else if(op==='scores')value=['portal-grades'];
      else throw Error('Unexpected call '+op);
      return {ok:true,json:async()=>value};
    }
  };
  vm.runInNewContext(code,context);
  return {
    events,
    call(op,args={}){return new Promise((resolve,reject)=>{replies.set(++seq,{resolve,reject});window.Device.invoke(seq,op,JSON.stringify(args));});},
  };
}

const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('the main login button opens the local school page without checking or requiring extensions',async()=>{
  const ui=browser({native:true});
  await ui.call('state');
  const account=await ui.call('loginSSO');
  assert.equal(account.connected,true);
  assert.deepEqual(await ui.call('scores'),['portal-grades']);
  assert.deepEqual(ui.events,[['rpc','state'],['rpc','loginSSO'],['rpc','scores']]);

  const installed=browser({native:true,extension:true});
  await installed.call('state');
  assert.equal((await installed.call('loginSSO')).authMode,'localWindow');
  assert.deepEqual(installed.events,[['rpc','state'],['rpc','loginSSO']]);
});

test('installed local extension opens the one school tab and binds the result',async()=>{
  const ui=browser({extension:true});
  await ui.call('state');
  assert.equal((await ui.call('loginSSO')).authMode,'browser');
  assert.deepEqual(ui.events,[['rpc','state'],['probe'],['extension',true],['rpc','webSSOBind']]);
});

test('registered web sign-in navigates the current tab to Canvas and restores the verified session on return',async()=>{
  const ui=browser({local:true,extension:true,oauth:true,login:()=>({authUrl}),resume:()=>connected});
  await ui.call('state');
  ui.call('loginSSO');
  await tick();
  assert.deepEqual(ui.events,[['rpc','state'],['rpc','loginSSO'],['assign',authUrl]]);
  const returned=browser({local:true,extension:true,oauth:true,resume:()=>connected});
  await returned.call('state');
  assert.equal((await returned.call('resumeSSO')).user,'27');
  assert.deepEqual(returned.events,[['rpc','state'],['rpc','resumeSSO']]);
});

test('an unexpected authorization destination does not navigate the browser',async()=>{
  const invalid=browser({local:false,oauth:true,login:()=>({authUrl:'https://example.org/foo'})});
  await invalid.call('state');
  await assert.rejects(invalid.call('loginSSO'),/授权地址无效/);
  assert.deepEqual(invalid.events,[['rpc','state'],['rpc','loginSSO']]);
});
