/* Page side of the optional local-only Chromium extension. */
(() => {
  const LOCAL = new Set(['http://127.0.0.1:8765', 'http://localhost:8765',
    'http://127.0.0.1:13333', 'http://localhost:13333']);
  const pending = new Map();
  const channel = 'sjtu-canvas-helper-teaching-v1';
  const here = location.origin;
  const scopes = new Map();
  let installed = false;
  const storagePrefix = flow => 'canvas-teaching-session:' + flow + ':';
  function scope(owner, flow) {
    owner = String(owner || '');
    const previous = scopes.get(owner);
    if (previous && previous !== flow) {
      const prefix = storagePrefix(previous);
      for (let i=sessionStorage.length-1; i>=0; i--) {
        const k=sessionStorage.key(i);
        if (k?.startsWith(prefix)) sessionStorage.removeItem(k);
      }
    }
    if (flow) scopes.set(owner, flow); else scopes.delete(owner);
  }
  // Only an extension-confirmed grant from this tab can select a cache. A duplicated
  // browser tab may inherit sessionStorage, but never inherits the original tab grant.
  function cache(owner) {
    if (!installed) return null;
    const flow = scopes.get(String(owner || ''));
    return {
      read(k, fallback) {
        if (!flow) return fallback;
        try { return JSON.parse(sessionStorage.getItem(storagePrefix(flow)+k)) ?? fallback; }
        catch (_) { return fallback; }
      },
      write(k, value) { if (flow) sessionStorage.setItem(storagePrefix(flow)+k, JSON.stringify(value)); }
    };
  }
  window.addEventListener('message', event => {
    const m = event.data;
    if (event.source !== window || event.origin !== here || m?.channel !== channel || m.direction !== 'reply') return;
    const item = pending.get(m.id);
    if (!item) return;
    clearTimeout(item.timer); pending.delete(m.id);
    if (m.error) item.reject(Error(m.error)); else item.resolve(m.value);
  });
  function send(op, owner, args = {}, timeout = 45000) {
    if (!LOCAL.has(here) || window.top !== window) return Promise.reject(Error('该地址不支持本机教务扩展'));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {pending.delete(id); reject(Error('教务扩展未响应，请检查教务标签页'));}, timeout);
      pending.set(id, {resolve, reject, timer});
      window.postMessage({channel, direction:'request', id, op, owner:String(owner || ''), args}, here);
    });
  }
  async function available() {
    try { installed = await send('probe', '', {}, 350) === true; return installed; }
    catch (_) { installed = false; return false; }
  }
  async function invoke(op, args, owner) {
    if (op !== 'academicLogin') {
      const value = await send(op, owner, args);
      if (op === 'academicSession' || op === 'resumeAcademic')
        scope(owner, value ? await send('scope', owner) : null);
      return value;
    }
    const ticket = await send('begin', owner);
    while (Date.now() < ticket.expires) {
      const status = await send('poll', owner, {flow:ticket.flow});
      if (status === 'linked') { scope(owner, ticket.flow); return true; }
      if (status !== 'pending') return false;
      await new Promise(resolve => setTimeout(resolve, 950));
    }
    throw Error('关联教务账号已超时，请再次点击同步');
  }
  async function supportsSSO(){
    try{return await send('probeSSO','',{},500)===true;}catch(_){return false;}
  }
  async function connectCanvas(interactive){
    const ticket=await send('canvasBegin','',{interactive});
    if(!ticket)return null;
    if(ticket.user)return ticket.user;
    let expires=ticket.expires;
    while(Date.now()<expires){
      const state=await send('canvasPoll','',{flow:ticket.flow});
      if(!state)return null;if(state.status==='linked')return state.user;
      expires=state.expires||expires;
      await new Promise(resolve=>setTimeout(resolve,350));
    }
    const last=await send('canvasPoll','',{flow:ticket.flow});
    if(last?.status==='linked')return last.user;
    if(interactive)throw Error('等待学校登录超时，请重新连接');return null;
  }
  async function academicAfterSSO(owner){
    // Let the immediately following silent academic read see its new official portal grant.
    for(let i=0;i<16;i++){
      if(await send('scope',owner))return;
      await new Promise(resolve=>setTimeout(resolve,400));
    }
  }
  window.SchoolConnector = {localOrigin:LOCAL.has(here), available, invoke, cache, supportsSSO,connectCanvas,academicAfterSSO,
    canvas:(kind,args,owner)=>send('canvasRead',owner,{kind,value:args},120000),
    disconnect(owner) {
    scope(owner, null);
    return Promise.allSettled([send('disconnect', owner, {}, 600),send('canvasDisconnect',owner,{},600)]);
  }};
})();
