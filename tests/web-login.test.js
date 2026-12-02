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

function browser({local=true, extension=false, native=false, oauth=false, popupAllowed=true, login, resume}={}) {
  const events=[], listeners=new Map(), localStorage=storage(), sessionStorage=storage();
  const replies=new Map();
  let seq=0, openPopup;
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
    open(url,target,features){
      assert.equal(url,'about:blank');
      assert.equal(target,'_blank');
      assert.equal(features,undefined);
      events.push(['popup']);
      if(!popupAllowed)return null;
      openPopup={
        sessionStorage:storage(),document:{body:{}},closed:false,
        close(){this.closed=true;},
        location:{replace:url=>events.push(['navigate',url])}
      };
      return openPopup;
    },
    reply(id,value,error){const cb=replies.get(id);replies.delete(id);if(error)cb.reject(Error(error));else cb.resolve(value);},
    addEventListener:(event,fn)=>listeners.set(event,fn),
    removeEventListener:(event,fn)=>{if(listeners.get(event)===fn)listeners.delete(event);}
  };
  const document={querySelector:()=>null,addEventListener(){}};
  const context={
    document,window,location,localStorage,sessionStorage,navigator:{},URL,crypto:webcrypto,AbortController,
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
    events,window,get popup(){return openPopup;},
    call(op,args={}){return new Promise((resolve,reject)=>{replies.set(++seq,{resolve,reject});window.Device.invoke(seq,op,JSON.stringify(args));});},
    finishCallback(){
      const marker=openPopup.sessionStorage.getItem('canvas-helper:oauth-window');
      assert.ok(marker);
      listeners.get('storage')({key:'canvas-helper:oauth-complete',newValue:marker,storageArea:localStorage});
    }
  };
}

const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('local tab login offers first-time extension setup and keeps a separate school window as an explicit fallback',async()=>{
  const ui=browser({native:true});
  await ui.call('state');
  const missing=await ui.call('loginSSO');
  assert.equal(missing.browserSetup,true);
  assert.equal(missing.connected,false);
  assert.deepEqual(ui.events,[['rpc','state'],['probe'],['rpc','state']]);
  const account=await ui.call('loginSSO',{separateWindow:true});
  assert.equal(account.connected,true);
  assert.deepEqual(await ui.call('scores'),['portal-grades']);
  assert.deepEqual(ui.events.slice(-2),[['rpc','loginSSO'],['rpc','scores']]);
});

test('installed local extension opens the one school tab and binds the result',async()=>{
  const ui=browser({native:true,extension:true});
  await ui.call('state');
  assert.equal((await ui.call('loginSSO')).authMode,'browser');
  assert.deepEqual(ui.events,[['rpc','state'],['probe'],['extension',true],['rpc','webSSOBind']]);
});

test('hosted login reserves a normal tab immediately and waits for a verified server callback',async()=>{
  const ui=browser({local:false,oauth:true,login:()=>({authUrl}),resume:()=>connected});
  await ui.call('state');
  const pending=ui.call('loginSSO');
  assert.deepEqual(ui.events.slice(1),[['popup'],['rpc','loginSSO']]);
  await tick();
  assert.deepEqual(ui.events.at(-1),['navigate',authUrl]);
  assert.equal(ui.popup.opener,null);
  ui.finishCallback();
  assert.equal((await pending).user,'27');
  assert.deepEqual(ui.events.at(-1),['rpc','resumeSSO']);
  assert.equal(ui.popup.closed,true);
});

test('closing the school window before authorization returns to the logged-out page',async()=>{
  const ui=browser({local:false,oauth:true,login:()=>({authUrl})});
  await ui.call('state');
  const pending=ui.call('loginSSO');await tick();
  ui.popup.close();
  assert.equal((await pending).connected,false);
});

test('a blocked popup navigates the same tab, and a non-school OAuth address is rejected',async()=>{
  const ui=browser({local:false,oauth:true,popupAllowed:false,login:()=>({authUrl})});
  await ui.call('state');
  ui.call('loginSSO');await tick();
  assert.deepEqual(ui.events.at(-1),['assign',authUrl]);

  const invalid=browser({local:false,oauth:true,login:()=>({authUrl:'https://example.org/foo'})});
  await invalid.call('state');
  await assert.rejects(invalid.call('loginSSO'),/授权地址无效/);
  assert.equal(invalid.popup.closed,true);
});
