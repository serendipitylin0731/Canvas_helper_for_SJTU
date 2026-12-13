'use strict';
const M=Model, main=document.querySelector('#main'), topBar=document.querySelector('#top'), nav=document.querySelector('#tabs');
const webWorkspace=document.body?.classList?.contains('web-workspace');
const iconPaths={
  campusCode:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM6.5 6.5h.01m11 0h.01m-11 11h.01M14 14h3v3h4m-7 4v-2m4 2h3',
  sidebarOpen:'M3 4h18v16H3zM9 4v16m4-11 3 3-3 3',
  scanCode:'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M2 12h20M8 8v1m4-3v3m4-2v2M8 15v2m4-2v3m4-3v1',
  sidebar:'M3 4h18v16H3zM9 4v16m7-11-3 3 3 3',book:'M3 4c3.4-.6 6.4.4 9 2.6C14.6 4.4 17.6 3.4 21 4v14c-3.4-.6-6.4.5-9 2.8C9.4 18.5 6.4 17.4 3 18Zm9 2.6v14M6.4 8.4l2.3 1.1m6.6 0 2.3-1.1',
  home:'m3 10 9-7 9 7v10h-6v-6H9v6H3z',calendar:'M4 6h16v15H4zM4 10h16M8 3v5m8-5v5m-9 6h3m3 0h3',
  grades:'M5 3h11l3 3v15H5zM8 16v-3m4 3V9m4 7v-5',settings:'M3 7h5m5 0h8M3 17h10m5 0h3M10.5 4.5a2.5 2.5 0 1 0 .01 0zm5 10a2.5 2.5 0 1 0 .01 0z',
  clock:'M12 3a9 9 0 1 0 .01 0zM12 7v5l3 2',next:'m9 5 7 7-7 7',back:'m15 5-7 7 7 7',refresh:'M20 10a8 8 0 1 0-.7 6M20 4v6h-6',
  file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 16h6',film:'M3 5h18v14H3zM10 9l5 3-5 3z',pin:'M12 21s7-7 7-12a7 7 0 1 0-14 0c0 5 7 12 7 12zm0-15a3 3 0 1 0 .01 0z',
  folder:'M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Zm0 1h18',
  arrow:'M4 12h15m-6-6 6 6-6 6',external:'M14 4h6v6m0-6-9 9M10 5H5v14h14v-5',upload:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5'
};
let state={}, stack=[{page:'home'}], seq=0, version=0, incomingRoute='', toastTimer;
let courses=[], cache=new Map(), sharedFiles=[];
let filePreload={seen:new Set(),queue:[]};
let courseRequest=0;
let pageReaders=[],academicViews=[];
let campusForeground=null,campusReads=new Map();
const examReads=new Map();
let scheduleRevision=0,gradeRevision=0;
let restoring=false, signingIn=false, loginError='';
let loginPoll;
const signedOutKey='canvas-helper:sso-signed-out';
let loginGeneration=0;
let academicActive=false, resumingAcademic=false, portalEpoch=0;
const guestSchool=new Map();
const waiting=new Map();
const current=()=>stack[stack.length-1];
const standaloneChat=typeof location!=='undefined' && location.hash==='#course-assistant';
const assistant=window.CourseAssistant?.mount({call,standalone:standaloneChat,platform:()=>standaloneChat?'android':state.platform});
let previewChat=null;

function updateAssistant(r){
  let course=r.c;
  if(r.page==='lesson')course=r.event?.course||courses.find(c=>c.name===r.event?.title)?.id;
  const active=!state.browserDirect && state.connected && course && ['course','assignment','lesson'].includes(r.page);
  document.body.classList.toggle('with-course-chat',!!(active||previewChat));
  if(previewChat){assistant?.setPage(previewChat);return;}
  if(!active){assistant?.hide();return;}
  const title=()=>main.querySelector('h1')?.textContent||courseName(course);
  assistant?.setPage({user:state.user,course,courseName:courseName(course),title,
    id:[r.page,r.a,r.tab,r.tab==='files'?r.folderTrail?.at(-1)?.id:''].join('/'),
    readContext:()=>{
      if(current()!==r)throw Error('资料已切换，请重新选择当前页面。');
      if(main.querySelector('.loading'))throw Error('资料正在读取，请稍后重试。');
      // Only take the displayed course content. Form values, URLs and app settings stay on device.
      const material=main.querySelector('[data-chat-material]')||main;
      const selection=window.getSelection();
      const selected=selection?.rangeCount && material.contains(selection.getRangeAt(0).commonAncestorContainer) ? selection.toString().trim() : '';
      return {title:title(),text:(selected||material.innerText).slice(0,12000)};
    }});
}
window.coursePreviewChat=({course,courseName,title,host,readContext,localMaterial})=>{
  if(state.browserDirect||!state.connected||!course)return ()=>{};
  const previous=previewChat, source={user:state.user,course,courseName,title,host,readContext,localMaterial};
  previewChat=source;updateAssistant(current());
  return ()=>{if(previewChat===source){assistant?.close();previewChat=previous;updateAssistant(current());}};
};
const tabs=[['home','首页','home'],['courses','课程','book'],['schedule','日程','calendar'],['grades','成绩','grades']];
function el(tag,cls,text){
  const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node;
}
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');p.setAttribute('d',iconPaths[name]||iconPaths.file);svg.append(p);return svg;
}
function button(label,fn,cls='btn'){
  const b=el('button',cls,label);b.type='button';
  b.addEventListener('click',()=>Promise.resolve().then(fn).catch(e=>toast(e.message)));return b;
}
function ib(label,symbol,fn){const b=button('',fn,'icon-btn');b.setAttribute('aria-label',label);b.append(icon(symbol));return b;}
function toast(msg,openImport){
  const t=document.querySelector('#toast');t.textContent=msg;clearTimeout(toastTimer);
  if(openImport)t.append(button('导入文件',()=>{t.replaceChildren();return openImport();},'toast-import'));
  toastTimer=setTimeout(()=>t.textContent='',openImport?12000:4500);
}
function call(op,args={}){
  return new Promise((resolve,reject)=>{const id=++seq;waiting.set(id,{resolve,reject});Device.invoke(id,op,JSON.stringify(args));});
}
window.reply=(id,val,err)=>{const cb=waiting.get(id);if(!cb)return;waiting.delete(id);err?cb.reject(Error(err)):cb.resolve(val);};
function memo(key,load,store=cache){
  if(!store.has(key)){
    const promise=load().catch(e=>{if(store.get(key)===promise)store.delete(key);throw e;});
    store.set(key,promise);
  }
  return store.get(key);
}
function api(path,list=true,store=cache){return memo((list?'L':'O')+path,()=>call('api',{path,list}),store);}
function stored(k,fallback){
  const portal=window.SchoolConnector?.cache(state.user);
  if(portal)return portal.read(k,fallback);
  if(!state.user)return guestSchool.get(k)??fallback;
  try{return JSON.parse(localStorage.getItem('u'+state.user+k))??fallback;}catch(e){return fallback;}
}
function save(k,v){
  const portal=window.SchoolConnector?.cache(state.user);
  if(portal)portal.write(k,v);
  else if(state.user)localStorage.setItem('u'+state.user+k,JSON.stringify(v));
  else guestSchool.set(k,v);
}
function resetAcademic(){
  portalEpoch++;academicActive=false;resumingAcademic=false;guestSchool.clear();
  syncing=false;syncError='';syncMessage='';
}
function apply(s){
  if(String(state.user||'')!==String(s.user||'')){
    resetAcademic();campusReads=new Map();cache=new Map();filePreload={seen:new Set(),queue:[]};courses=[];sharedFiles=[];previewChat=null;
    if(state.user){assistant?.hide();stack=[{page:'home'}];incomingRoute='';}
  }
  state={...s,supportsSSO:s.supportsSSO??state.supportsSSO,platform:s.platform??state.platform};
  document.documentElement.classList.toggle('dark',s.dark);
}
function signedOut(){
  try{return localStorage.getItem(signedOutKey)==='1';}catch(_){return false;}
}
function rememberSignOut(value){
  try{if(value)localStorage.setItem(signedOutKey,'1');else localStorage.removeItem(signedOutKey);}catch(_){}
}
window.systemTheme=dark=>{if(state.theme==='system'){state.dark=dark;document.documentElement.classList.toggle('dark',dark);}};
window.addEventListener?.('storage',e=>{
  if(e.key===signedOutKey && e.newValue==='1' && state.supportsSSO){
    if(state.browserDirect){window.DirectSchool.logout();returnFromSchool=false;}
    loginGeneration++;restoring=false;signingIn=false;loginError='';
    apply({...state,...(state.browserDirect?window.DirectSchool.state():{}),connected:false,user:'',ssoPending:false});root('home');
  }
  if(e.key==='canvas-helper:school-signed-in' && e.newValue && state.platform==='web' && !state.connected && !state.ssoPending && !signedOut()){
    unifiedLogin(false);
  }
});
let activityVisible=true;
function updateMotion(){
  document.documentElement.classList.toggle('background-paused',!activityVisible||document.hidden);
  if(activityVisible&&!document.hidden)campusForeground?.();
}
setInterval(()=>{if(activityVisible&&!document.hidden)campusForeground?.();},60000);
window.appVisibility=visible=>{
  activityVisible=visible;updateMotion();
  const route=current();
  if(visible&&state.platform==='android'&&state.remind&&route.page==='settings'){
    call('reminderAlarmStatus').then(exact=>{
      if(current()!==route||exact===state.exactReminders)return;
      state.exactReminders=exact;render();
    }).catch(()=>{});
  }
};
document.addEventListener('visibilitychange',updateMotion);
if(document.hidden)updateMotion();
function go(page,props={}){stack.push({page,...props});render();}
function root(page){stack=[{page}];render();}
if(webWorkspace)document.querySelector('#workspace-home').addEventListener('click',()=>root('home'));
window.back=()=>{
  const dialog=document.querySelector('#confirm');
  if(dialog.open){dialog.close();return true;}
  const editor=document.querySelector('.agenda-event-editor[open]');
  if(editor){editor.close();return true;}
  if(assistant?.close())return true;
  const r=current();
  if(r.tab==='files' && r.folderTrail?.length){r.folderTrail=r.folderTrail.slice(0,-1);render();return true;}
  if(stack.length>1){stack.pop();render();return true;}
  if(current().page!=='home'){root('home');return true;}return false;
};
function pressed(b,on){b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));}
function segments(host,choices,value,change){
  const bar=el('div','seg');
  choices.forEach(([key,label])=>{const b=button(label,()=>change(key),'');pressed(b,key===value);bar.append(b);});host.append(bar);
}
function heading(host,title,kicker){const m=el('div','mast');if(kicker)m.append(el('p','',kicker));m.append(el('h1','',title));host.append(m);}
function section(host,title,count,link,fn){
  const h=el('div','group-head'),l=el('div','group-title');l.append(el('h2','',title));
  if(count!=null)l.append(el('span','count',count));h.append(l);if(link)h.append(button(link,fn,'text-btn'));host.append(h);
}
function empty(host,msg,label,fn){const d=el('div','empty');d.append(el('p','',msg));if(label)d.append(button(label,fn,'text-btn'));host.append(d);}
// Compare the projected view, including action targets. Countdown ticks and sync timestamps
// describe the time of observation and do not indicate a change from either school service.
function updateSection(zone,paint){
  const next=el('div'),afterMount=paint(next);
  const snapshot=next.cloneNode(true);
  for(const chip of snapshot.querySelectorAll('[data-due]')){chip.replaceChildren();chip.className='chip';}
  for(const note of snapshot.querySelectorAll('[data-sync-time]'))note.textContent='';
  const signature=snapshot.outerHTML;
  if(signature===zone.viewSignature)return false;
  const scroll=zone.querySelector('.agenda-scroll')?.scrollLeft||0;
  const upload=zone.querySelector('[data-upload]'),slot=next.querySelector('[data-upload]');
  const keepUpload=upload && slot && upload.dataset.upload===slot.dataset.upload;
  if(keepUpload)slot.replaceWith(upload);
  zone.className=next.className;
  zone.replaceChildren(...Array.from(next.childNodes));
  zone.viewSignature=signature;
  if(scroll && zone.querySelector('.agenda-scroll'))zone.querySelector('.agenda-scroll').scrollLeft=scroll;
  if(typeof afterMount==='function' && !keepUpload)afterMount();
  return true;
}
let schoolInteraction=Promise.resolve();
function interactWithSchool(active,open){
  const result=schoolInteraction.then(()=>active()?open():false);
  schoolInteraction=result.catch(()=>{});
  return result;
}
async function chooseSchoolImport(options,active){
  if(!active())return;
  let chosen;
  if(options.size===1)chosen=options.values().next().value;
  else{
    const dialog=el('dialog','agenda-editor');
    dialog.append(el('h2','','导入学校文件'));
    for(const [label,importFile] of options)dialog.append(button(label,()=>{chosen=importFile;dialog.close();},'text-btn'));
    dialog.append(button('关闭',()=>dialog.close()));
    document.body.append(dialog);
    await new Promise(resolve=>{dialog.onclose=resolve;dialog.showModal();});
    dialog.remove();
  }
  if(chosen&&active())await chosen();
}
async function refreshPage(control){
  if(control.disabled)return;
  if(state.browserDirect){
    const missing=sourcesFor(current().page).filter(source=>state[source+'Status']!=='ready');
    if(missing.length){
      control.disabled=true;
      try{await checkBrowserSchools(missing);}finally{control.disabled=false;}
      if(!control.isConnected)return;
      if(!pageReaders.length){toast('学校连接尚未就绪');return;}
    }
  }
  const ticket=version,owner=state.user,fresh=new Map();
  const active=()=>ticket===version && owner===state.user && control.isConnected;
  fresh.isCurrent=active;fresh.imports=new Map();fresh.recoveries=[];
  control.disabled=true;control.setAttribute('aria-busy','true');
  try{
    const results=await Promise.allSettled(pageReaders.map(read=>read(fresh,active)));
    // A silent SSO attempt may still own the native school window. Finish all reads
    // before opening a login, then retry only the source whose session expired.
    if(fresh.recoveries.length&&active())await Promise.allSettled(campusReads.values());
    for(const recover of fresh.recoveries){
      if(!active())return;
      results.push(...await Promise.allSettled([interactWithSchool(active,recover)]));
    }
    if(!active())return;
    for(const [key,value] of fresh)cache.set(key,value);
    const changed=results.some(r=>r.status==='fulfilled'&&r.value);
    const failure=results.find(r=>r.status==='rejected');
    const notice=failure?(changed?'部分内容已更新 · ':'刷新未完成 · ')+failure.reason.message:
      changed?'更新完成':fresh.imports.size?'已核对现有数据，可导入学校文件':'已经是最新版';
    toast(notice,fresh.imports.size?()=>interactWithSchool(active,()=>chooseSchoolImport(fresh.imports,active)):null);
  }finally{control.disabled=false;control.removeAttribute('aria-busy');}
}
function loading(host,fn,pendingHeader){
  const zone=el('div');host.append(zone);
  const ticket=version;let sequence=0;
  async function run(store,refresh=false){
    const attempt=++sequence;
    if(!refresh){
      zone.replaceChildren();pendingHeader?.(zone);
      zone.append(el('div','loading','正在读取…'));
    }
    try{
      const paint=await fn(store);
      if(attempt!==sequence||ticket!==version||!zone.isConnected)return false;
      return updateSection(zone,paint);
    }catch(e){
      if(attempt!==sequence||ticket!==version||!zone.isConnected)return false;
      if(!zone.viewSignature){
        const err=el('div','error');err.append(el('p','',e.message),button('重试',()=>run(cache),'text-btn'));
        zone.replaceChildren();pendingHeader?.(zone);zone.append(err);
      }
      if(refresh)throw e;
      return false;
    }
  }
  pageReaders.push(store=>run(store,true));run(cache);return zone;
}
function infoRow(host,title,sub,glyph,fn){
  const row=button('',fn,'item');if(glyph)row.append(icon(glyph));
  const body=el('div');body.append(el('h3','',title));if(sub)body.append(el('small','',sub));row.append(body,icon('next'));host.append(row);return row;
}
function ask(title,body,yes){
  const d=document.querySelector('#confirm');if(d.open)d.close();
  d.querySelector('h2').textContent=title;d.querySelector('.dialog-body').textContent=body;
  return new Promise(resolve=>{
    let chosen=false;
    const foot=d.querySelector('footer');foot.replaceChildren(button('取消',()=>d.close()),button(yes,()=>{chosen=true;d.close();},'btn primary'));
    d.addEventListener('close',()=>resolve(chosen),{once:true});d.showModal();
  });
}
function navigationButton(label,symbol,activate,cls=''){
  const control=button('',activate,cls);
  control.title=label;control.setAttribute('aria-label',label);
  const glyph=el('span','tab-icon');glyph.append(icon(symbol));
  control.append(glyph,el('span','',label));
  return control;
}
function railToggle(){
  const toggle=button('',()=>{
    const closed=!document.body.classList.contains('rail-closed');
    setRail(closed);
    try{localStorage.setItem('canvas-helper:rail',closed?'closed':'open');}catch(_){}
  },'rail-toggle');
  toggle.setAttribute('aria-controls','workspace-rail');
  function setRail(closed){
    document.body.classList.toggle('rail-closed',closed);
    const label=closed?'展开侧栏':'收起侧栏';
    toggle.title=label;toggle.setAttribute('aria-label',label);toggle.setAttribute('aria-expanded',String(!closed));
    const glyph=el('span','tab-icon');glyph.append(icon(closed?'sidebarOpen':'sidebar'));
    toggle.replaceChildren(glyph,el('span','',label));
  }
  let closed=false;
  try{closed=localStorage.getItem('canvas-helper:rail')==='closed';}catch(_){}
  setRail(closed);return toggle;
}
function workspaceHeader(route){
  const guest=!state.connected&&!state.browserDirect;
  document.body.dataset.view=guest?'signin':'workspace';
  if(guest){
    if(stack.length>1)topBar.append(button('返回登录',()=>window.back(),'back'));
    return;
  }
  const trail=el('div','workspace-path');
  const parent=stack[0].page;
  const primary=tabs.find(([key])=>key===parent)?.[1]||'设置';
  if(stack.length>1){
    trail.append(button(primary,()=>root(parent)),el('span','path-divider','/'));
    const previous=stack.at(-2);
    if(stack.length>2&&previous.page==='course'){
      trail.append(button(courseName(previous.c),()=>window.back()),el('span','path-divider','/'));
    }
  }
  const detail={course:'课程详情',assignment:'作业详情',lesson:'日程详情',anchors:'学期设置',settings:'设置',share:'提交作业'};
  const label=el('span','',stack.length>1?(detail[route.page]||primary):primary);
  label.setAttribute('aria-current','page');trail.append(label);topBar.append(trail);
}
function render(){
  version++;pageReaders=[];academicViews=[];campusForeground=null;const r=current();
  main.replaceChildren();topBar.replaceChildren();nav.replaceChildren();window.scrollTo(0,0);
  if(webWorkspace)workspaceHeader(r);
  else if(stack.length>1){const b=button('',()=>window.back(),'back');b.append(icon('back'),el('span','','返回'));topBar.append(b);}
  else {
    const brand=state.connected?button('',()=>root('home'),'brand'):el('div','brand');
    if(state.connected)brand.setAttribute('aria-label','返回首页');
    const mark=el('span','brand-mark');mark.append(icon('book'));brand.append(mark,el('span','','Canvas Helper'));topBar.append(brand);
  }
  if(!state.connected&&!state.browserDirect){
    if(window.DesktopWindow&&r.page==='settings')settings();
    else {
      schoolLoginPage();
      if(window.DesktopWindow)main.append(button('桌面设置',()=>go('settings'),'text-btn'));
    }
    updateAssistant(r);return;
  }
  const refresh=webWorkspace?navigationButton('刷新','refresh',()=>refreshPage(refresh),'rail-refresh')
    :ib('刷新','refresh',()=>refreshPage(refresh));
  if(!webWorkspace){
    const a=el('div','line');
    a.append(refresh,ib('设置','settings',()=>{if(r.page!=='settings')go('settings');}));
    topBar.append(a);
  }
  const destinations=webWorkspace?[...tabs,['settings','设置','settings']]:tabs;
  for(const [key,label,symbol] of destinations){
    const b=navigationButton(label,symbol,()=>root(key));const on=stack[0].page===key;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');
    if(webWorkspace){
      if(key==='settings')nav.append(refresh,railToggle());
      b.dataset.destination=key;
    }
    nav.append(b);
  }
  const views={home,courses:courseList,course:coursePage,assignment:assignmentPage,schedule,grades,settings,lesson:lessonPage,share:sharePage,anchors:anchorPage};
  if(state.browserDirect)browserConnections(r.page);
  if(state.browserDirect&&!state.connected&&r.page==='courses')heading(main,'我的课程','Canvas 课程');
  else (views[r.page]||home)(r);
  if(['home','schedule','grades','settings','anchors'].includes(r.page)){
    const feedback=el('div');feedback.id='portal-feedback';main.prepend(feedback);paintSync();
  }
  updateAssistant(r);
  if(!pageReaders.length&&(!state.browserDirect||sourcesFor(r.page).every(s=>state[s+'Status']==='ready')))refresh.remove();
}
let pendingBrowserCheck, returnFromSchool=false;
function sourcesFor(page){
  if(page==='grades'||page==='anchors')return ['academic'];
  if(['courses','course','assignment'].includes(page))return ['canvas'];
  return ['canvas','academic'];
}
function checkBrowserSchools(sources,startup=false){
  if(pendingBrowserCheck)return pendingBrowserCheck;
  rememberSignOut(false);
  const attempt=++loginGeneration;
  async function check(requested){
    const result=await call('checkSchools',{sources:requested});
    if(attempt!==loginGeneration)return;
    const before=state;
    apply(result);
    if(before.user!==result.user||before.academicStatus!==result.academicStatus||before.canvasStatus!==result.canvasStatus){
      render();
      if(result.academicStatus==='ready')restoreAcademic(false);
      if(result.connected)handleIncoming();
    }
    return result;
  }
  pendingBrowserCheck=check(sources).then(async first=>{
    if(!startup||!['unreadable','invalid'].includes(first?.academicStatus))return;
    await academicRetryDelay();
    if(attempt===loginGeneration&&!signedOut())await check(['academic']);
  }).catch(e=>toast(e.message)).finally(()=>{
    pendingBrowserCheck=null;
    for(const control of document.querySelectorAll('[data-school-check]')){
      control.disabled=false;control.textContent='重新检查';
    }
  });
  for(const control of document.querySelectorAll('[data-school-check]')){
    control.disabled=true;control.textContent='正在检查…';
  }
  return pendingBrowserCheck;
}
window.addEventListener?.('focus',()=>{
  if(!state.browserDirect||!returnFromSchool||signedOut())return;
  returnFromSchool=false;checkBrowserSchools(sourcesFor(current().page));
});
function browserConnections(page){
  const pending=sourcesFor(page).filter(s=>state[s+'Status']!=='ready');
  if(!pending.length)return;
  const box=el('section','box school-connections');box.setAttribute('aria-label','学校连接');
  const errors={idle:'等待检查',login:'需要 jAccount 登录',unreadable:'浏览器无法读取响应，请检查网络或学校的跨域访问权限。',
    invalid:'学校未返回可识别的数据。',mismatch:'无法核对两个平台的学号，请确认使用同一 jAccount。'};
  for(const source of pending){
    const academic=source==='academic';
    const row=el('div','school-connection'),info=el('div');
    info.append(el('strong','',academic?'教学信息服务网':'Canvas'),el('small','',errors[state[source+'Status']]||'连接未确认'));
    const link=el('a','text-btn',academic?'登录教务':'登录 Canvas');
    link.href=academic?'https://i.sjtu.edu.cn/jaccountlogin':'https://oc.sjtu.edu.cn/login/openid_connect';
    link.target='_blank';link.rel='noopener noreferrer';link.onclick=()=>{rememberSignOut(false);returnFromSchool=true;};
    row.append(info,link);box.append(row);
  }
  const retry=button(pendingBrowserCheck?'正在检查…':'重新检查',()=>checkBrowserSchools(sourcesFor(page)),'text-btn');
  retry.dataset.schoolCheck='';retry.disabled=!!pendingBrowserCheck;box.append(retry);main.append(box);
}
function schoolLoginPage(){
  if(webWorkspace)heading(main,'登录工作台','交大统一身份认证');
  else heading(main,'登录 Canvas Helper','上海交通大学');
  const card=el('section','box guest-card sso-card');
  const localWindow=state.platform==='web' && state.localWindowSSO;
  const checking=restoring || state.ssoPending==='checking';
  const connecting=state.ssoPending==='connecting';
  if(state.hostedSSOUnavailable){
    card.append(el('p','half-note','本站尚未开通 jAccount 网页授权。可下载 Android 或 Windows 客户端，用 jAccount 登录。'));
  }else if(restoring || signingIn || state.ssoPending){
    const label=el('p',connecting?'signin-progress':'',connecting?'正在登录…':
      checking?'正在检查已有的交大登录状态…':'请在学校页面完成 jAccount 认证…');
    label.setAttribute('role','status');card.append(label);
    if(localWindow){
      if(checking)card.append(button('用 jAccount 登录',()=>unifiedLogin(true),'btn primary wide'));
      else if(!connecting)card.append(button('切回学校登录窗口',async()=>{
        if(!await call('focusLocalSSO'))toast('学校窗口尚未打开，可以稍后再试或取消登录。');
      },'btn primary wide'));
      if(!restoring)card.append(button('取消登录',cancelLocalLogin,'text-btn'));
    }
  }else{
    if(!webWorkspace)card.append(el('h2','','交大统一身份认证'));
    card.append(el('p','half-note','使用 jAccount 登录，查看课程、课表和正式成绩。'));
    if(loginError){const warning=el('p','sso-feedback',loginError);warning.setAttribute('role','status');card.append(warning);}
    const launch=button('用 jAccount 登录',()=>unifiedLogin(true),'btn primary wide');
    launch.dataset.ssoLogin='';card.append(launch);
    if(state.hasSaved || state.user)card.append(button('退出并清除本机账号',forgetAccount,'text-btn'));
  }
  main.append(card);
}
function continueSchoolLogin(checked){
  apply(checked);
  rememberSignOut(false);
  restoreAcademic();
  handleIncoming();
}
function watchSchoolLogin(attempt,deadline=Date.now()+310000){
  clearTimeout(loginPoll);
  loginPoll=setTimeout(async()=>{
    if(attempt!==loginGeneration || signedOut())return;
    try{
      const latest=await call('state');
      if(attempt!==loginGeneration || signedOut())return;
      if(latest.ssoPending && Date.now()<deadline){
        if(state.ssoPending!==latest.ssoPending){state.ssoPending=latest.ssoPending;render();}
        watchSchoolLogin(attempt,deadline);return;
      }
      if(latest.connected && latest.user && !latest.ssoPending){
        loginError='';continueSchoolLogin(latest);
      }else{
        apply({...latest,connected:false,ssoPending:false});
        loginError='尚未完成学校登录，可以重新打开学校窗口。';
      }
    }catch(e){
      if(attempt!==loginGeneration)return;
      state.ssoPending=false;loginError=e.message;
    }
    render();
  },1000);
}
function watchLoginProgress(attempt){
  loginPoll=setTimeout(async()=>{
    if(attempt!==loginGeneration || !signingIn)return;
    let latest;
    try{latest=await call('state');}catch(_){}
    if(attempt!==loginGeneration || !signingIn)return;
    if(latest?.ssoPending && state.ssoPending!==latest.ssoPending){
      state.ssoPending=latest.ssoPending;render();
    }
    watchLoginProgress(attempt);
  },350);
}
async function cancelLocalLogin(){
  const attempt=++loginGeneration;
  clearTimeout(loginPoll);
  try{
    const latest=await call('cancelLocalSSO');
    if(attempt!==loginGeneration)return;
    if(latest.connected && latest.user)continueSchoolLogin(latest);
    else apply({...latest,ssoPending:false});
  }catch(e){
    if(attempt!==loginGeneration)return;
    state.ssoPending=false;loginError=e.message;
  }finally{
    if(attempt===loginGeneration){signingIn=false;restoring=false;render();}
  }
}
async function unifiedLogin(interactive,autoOpen=false){
  if(signingIn || (restoring && !(interactive && state.platform==='web' && state.localWindowSSO)))return;
  const attempt=++loginGeneration;
  const explicitlyOut=signedOut()||state.signedOut===true;
  if(!interactive && explicitlyOut){render();return;}
  if(interactive)rememberSignOut(false); // A browser OAuth callback may reload the app before replying.
  loginError='';signingIn=interactive;restoring=!interactive;render();
  if(interactive&&webWorkspace&&(state.localWindowSSO||state.platform==='desktop'))watchLoginProgress(attempt);
  try{
    const checked=await call(interactive?'loginSSO':'resumeSSO');
    if(attempt!==loginGeneration)return;
    if(!signedOut() && checked?.ssoPending && !interactive){
      apply({...checked,connected:false});watchSchoolLogin(attempt);
    }else if(!signedOut() && checked?.connected && checked.user!=null && String(checked.user).trim()){
      apply({...checked,connected:true});rememberSignOut(false);
    }else{
      state.connected=false;state.ssoPending=false;
      loginError=interactive?'尚未完成学校登录，可以再次打开登录窗口。':'';
    }
  }catch(e){
    if(attempt!==loginGeneration)return;
    state.connected=false;state.ssoPending=false;loginError=e.message||'暂时无法连接学校，请重试。';
  }finally{
    if(attempt===loginGeneration){
      if(interactive)clearTimeout(loginPoll);
      signingIn=false;restoring=false;
      if(interactive && !state.connected && explicitlyOut)rememberSignOut(true);
      render();
    }
  }
  if(state.connected){restoreAcademic();handleIncoming();}
  else if(autoOpen && !signedOut() && state.autoSSO!==false && ['android','desktop'].includes(state.platform)){
    await unifiedLogin(true);
  }
}
async function forgetAccount(){
  if(signingIn||restoring||pendingBrowserCheck)throw Error('正在检查学校连接，请稍候');
  if(syncing)throw Error('正在同步，请稍候');
  const title='退出当前账号？';
  if(!await ask(title,'将清除本机的登录信息、课程对话和教务数据。','确认退出'))return;
  const user=state.user;resetAcademic();await call('logout');
  rememberSignOut(true);
  if(user)assistant?.clearUser(user);
  for(const k of ['terms','anchors','scheduleAt','schoolExams','officialGrades','gradeCourses','gradesAt','syncErrors','campusWeeks','campusLinked','personalEvents'])localStorage.removeItem('u'+user+k);
  cache.clear();courses=[];sharedFiles=[];loginError='';apply({...await call('state'),connected:false,user:''});root('home');
}
const courseQuery='include[]=term&include[]=teachers&include[]=total_scores';
async function allCourses(store=cache){
  const owner=state.user,request=++courseRequest;
  const [all,active,past]=await Promise.all([api('courses?'+courseQuery,true,store),api('courses?enrollment_state=active&'+courseQuery,true,store),api('courses?enrollment_state=completed&'+courseQuery,true,store)]);
  if(owner!==state.user)throw Error('当前账号已切换');
  const list=M.distinct([...active,...all,...past]).filter(c=>c.name);
  if(request===courseRequest && (!store.isCurrent||store.isCurrent())){
    courses=list;
    if(state.connected){preloadCourseDirectories(list);preloadAssignments(list,cache);}
  }
  return {courses:list,active:new Set(active.map(c=>c.id))};
}
function assignmentIndex(course,store){
  return memo('assignment-index/'+course,async()=>{
    const groups=await call('api',{path:M.assignmentListPath(course),list:true});
    return groups.flatMap(group=>(group.assignments||[]).filter(a=>a.published!==false).map(a=>{
      const {id,name,due_at,lock_at,points_possible,grading_type,submission_types}=a;
      const {score,grade,workflow_state,submitted_at,excused,missing,late_policy_status}=a.submission||{};
      return {id,name,due_at,lock_at,points_possible,grading_type,submission_types,
        submission:a.submission && {score,grade,workflow_state,submitted_at,excused,missing,late_policy_status}};
    }));
  },store);
}
async function preloadAssignments(list,store){
  if(store.preloadingAssignments)return;
  store.preloadingAssignments=true;
  try{
    for(const c of list){
      if(store!==cache||!state.connected)break;
      try{await assignmentIndex(c.id,store);}catch(_){/* Retry when the student opens this course. */}
    }
  }finally{store.preloadingAssignments=false;}
}
const fileName=f=>f.display_name||f.filename||'';
const byFileName=(a,b)=>M.compareNames(fileName(a),fileName(b));
function courseFileNames(course,store){
  return memo('file-names/'+course,async()=>{
    let rows;
    try{rows=await call('api',{path:'courses/'+course+'/files',list:true});}
    catch(error){
      if(/HTTP (403|404)\b/.test(error.message))return {error,scoped:new Map()};
      throw error;
    }
    const byFolder=new Map(),videos=[];
    for(const f of rows){
      if(f.hidden_for_user)continue;
      const file={id:f.id,display_name:fileName(f),size:f.size,locked_for_user:f.locked_for_user};
      const folder=String(f.folder_id);
      if(!byFolder.has(folder))byFolder.set(folder,[]);
      byFolder.get(folder).push(file);
      if(f['content-type']?.startsWith('video/')||/\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(file.display_name))videos.push(file);
    }
    for(const files of byFolder.values())files.sort(byFileName);
    return {byFolder,videos:videos.sort(byFileName)};
  },store);
}
async function warmDirectory(course,store){
  const [dirs,index]=await Promise.allSettled([api('courses/'+course+'/folders',true,store),courseFileNames(course,store)]);
  if(dirs.status!=='fulfilled'||index.status!=='fulfilled'||!index.value.scoped)return;
  // Some Canvas credentials allow individual directories but not the aggregate file list.
  const {scoped}=index.value;
  await memo('warm',async()=>{
    for(const folder of dirs.value){
      if(store!==cache||!state.connected)break;
      if(folder.files_count===0||M.courseFolder(dirs.value,[folder]).folder?.id!==folder.id)continue;
      try{await api('folders/'+folder.id+'/files',true,scoped);}
      catch(e){if(!/HTTP (403|404)\b/.test(e.message))break;}
    }
  },scoped);
}
async function preloadCourseDirectories(list){
  const work=filePreload,store=cache;
  for(const {id} of list){
    if(!work.seen.has(id)){work.seen.add(id);work.queue.push(id);}
  }
  if(work.running)return;
  work.running=true;
  // The roster puts active enrollments first. Leave network capacity for the foreground page.
  while(work===filePreload && state.connected && work.queue.length)await warmDirectory(work.queue.shift(),store);
  work.running=false;
}
const courseName=c=>courses.find(x=>x.id===Number(c))?.name||'课程';
const teachers=c=>(c.teachers||[]).map(t=>t.display_name||t.name).filter(Boolean).join('、');
const exact=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'未设截止日期';
function paintDeadline(b){
  const d=M.due(b.dataset.due,Date.now(),b.dataset.submission);
  b.className='chip '+d.tone;b.lastChild.textContent=d.label;
}
function chip(t,assignment){
  const b=el('span');b.dataset.due=t||'';b.dataset.submission=M.submissionStatus(assignment);
  b.append(icon('clock'),el('span'));paintDeadline(b);return b;
}
function taskCard(host,item){
  const b=button('',()=>item.a.id&&item.c?go('assignment',{c:item.c,a:item.a.id}):openWeb(item.url,item.title,item.c),'task');
  b.dataset.target=item.a.id&&item.c?item.c+'/'+item.a.id:item.url||'';
  b.append(el('div','meta',item.name),el('h3','',item.title),chip(item.due,item.a));
  if(item.score)b.append(scoreElement('strong',item.score));host.append(b);
}
function dashboardTasks(host){
  const zone=el('div');host.append(zone);
  let todos=null,byCourse=new Map(),sequence=0;
  const paint=()=>updateSection(zone,view=>{
    const tasks=M.todoRows(todos||[],byCourse);section(view,'近期待办',tasks.length);
    if(!tasks.length)empty(view,'控制面板暂时没有待办事项。');tasks.forEach(t=>taskCard(view,t));
  });
  async function read(store,refresh){
    const ticket=++sequence,owner=state.user,active=()=>ticket===sequence&&zone.isConnected&&state.user===owner;
    let changed=false;
    try{
      const taskRows=await api('users/self/todo',true,store);
      if(!active())return false;todos=taskRows;changed=paint();
      const list=await allCourses(store);
      const next=new Map();
      for(const course of list.courses.filter(c=>list.active.has(c.id))){
        if(!active())return false;
        try{
          const heads=await assignmentIndex(course.id,store);
          next.set(course.id,{name:course.name,assignments:heads});
        }catch(_){if(byCourse.has(course.id))next.set(course.id,byCourse.get(course.id));}
      }
      if(!active())return false;byCourse=next;return paint()||changed;
    }catch(e){
      if(!active())return false;
      if(!todos){zone.replaceChildren();empty(zone,e.message,'重试',()=>read(cache,false));}
      if(refresh)throw e;return changed;
    }
  }
  zone.append(el('p','busy-label','正在读取待办…'));pageReaders.push(store=>read(store,true));read(cache,false);
}

function home(){
  const today=M.dateKey(),d=new Date(today+'T12:00:00+08:00');
  heading(main,'今日概览',d.toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'}));
  if(state.platform==='android'){
    const shortcuts=el('div','campus-shortcuts');
    shortcuts.setAttribute('role','group');shortcuts.setAttribute('aria-label','校园快捷入口');
    for(const [label,symbol,action] of [['思源码','campusCode','unicode'],['扫一扫','scanCode','scan']]){
      const shortcut=button('',async()=>{
        if(!await call('campusShortcut',{action}))toast('已打开交我办，请点「'+label+'」');
      },'campus-shortcut');
      shortcut.append(icon(symbol),el('span','',label));shortcuts.append(shortcut);
    }
    main.append(shortcuts);
  }
  let tasksHost=main,scheduleHost=main;
  if(webWorkspace){
    const dashboard=el('div','workspace-dashboard');
    tasksHost=el('section','workspace-panel');scheduleHost=el('section','workspace-panel');
    dashboard.append(tasksHost,scheduleHost);main.append(dashboard);
  }
  if(state.browserDirect&&!state.connected){
    section(tasksHost,'近期待办');tasksHost.append(el('p','half-note','读取 Canvas 后显示作业和截止时间。'));
  }else dashboardTasks(tasksHost);
  section(scheduleHost,'今日日程',null,'查看本周',()=>root('schedule'));
  calendarControls(scheduleHost,today);
  lessonSection(scheduleHost,today,false);
}
function courseList(r){
  heading(main,'我的课程','Canvas 课程');
  const mode=r.mode||'active';
  segments(main,[['active','进行中'],['all','全部课程']],mode,x=>{r.mode=x;render();});
  loading(main,async store=>{const {courses,active}=await allCourses(store);return host=>{
    const shown=courses.filter(c=>mode==='all'||active.has(c.id));
    if(!shown.length)empty(host,'当前没有可查看的课程。');
    for(const [label,rows] of groups(shown,c=>c.term?.name||'其他课程')){
      section(host,label,rows.length);
      const group=webWorkspace?el('div','workspace-courses'):host;
      if(webWorkspace)host.append(group);
      rows.sort(M.byName).forEach(c=>{
        const b=button('',()=>go('course',{c:c.id}),'course'), tile=el('span','tile');tile.append(icon('book'));b.dataset.course=c.id;
        const txt=el('div');txt.append(el('h3','',c.name),el('small','',teachers(c)||c.course_code||'课程详情'));b.append(tile,txt);group.append(b);
      });
    }
  };});
}
function groups(rows,key){
  const m=new Map();
  rows.forEach(r=>{const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r);});
  return [...m].sort(([a],[b])=>M.compareNames(b,a));
}
function coursePage(r){
  const intro=el('div');main.append(intro);
  function courseIntro(c){
    return updateSection(intro,host=>{
      heading(host,c?.name||'课程详情',c?.term?.name||'Canvas 课程');
      if(c && teachers(c))host.append(el('p','half-note','授课教师 · '+teachers(c)));
    });
  }
  courseIntro(courses.find(x=>x.id===Number(r.c)));
  pageReaders.push(async(store,active)=>{
    const list=await allCourses(store);
    return active()&&courseIntro(list.courses.find(x=>x.id===Number(r.c)));
  });
  const tab=r.tab||'assignments';
  if(tab!=='files')warmDirectory(r.c,cache);
  segments(main,[['assignments','作业'],['files','文件'],['video','课堂视频'],['scores','课程评分']],tab,t=>{r.tab=t;render();});
  const prefix='courses/'+r.c;
  if(tab==='assignments'){
    loading(main,async store=>{
      const rows=await assignmentIndex(r.c,store);
      return host=>{
        if(!rows.length)empty(host,'本课程尚未发布作业。');
        const now=Date.now();
        for(const title of ['已评分','已提交','已截止','进行中','未设截止日期']){
          const items=rows.filter(a=>M.assignmentStatus(a,now)===title);
          if(!items.length)continue;
          items.sort((a,b)=>{
            const dates=(Date.parse(M.deadline(a))||0)-(Date.parse(M.deadline(b))||0);
            return (title==='进行中'?dates:-dates)||M.byName(a,b);
          });
          section(host,title,items.length);
          items.forEach(a=>taskCard(host,{a,c:r.c,name:courseName(r.c),title:a.name,due:M.deadline(a),score:M.assignmentScore(a)}));
        }
      };
    });return;
  }
  if(tab==='scores'){courseScores(r);return;}
  if(tab==='files'){courseFiles(r);return;}
  if(tab==='video'){
    loading(main,async store=>{
      const tabs=await api(prefix+'/tabs',true,store);
      const entry=tabs.find(t=>String(t.label).replace(/\s/g,'').includes('课堂视频新版')||(/课堂视频/.test(t.label)&&/新版/.test(t.label)));
      const tool=entry && /^context_external_tool_(\d+)$/.exec(entry.id);
      if(!tool)return host=>empty(host,'本课程未开放新版课堂视频。');
      const args={course:r.c,courseName:courseName(r.c),tool:Number(tool[1])};
      const recordings=await memo('recordings/'+r.c+'/'+args.tool,()=>call('recordings',args),store);
      return host=>{
        section(host,'课堂录播',recordings.length);
        if(!recordings.length)empty(host,'本课程暂无已发布的录播。');
        const box=el('div','box');host.append(box);
        for(const record of recordings){
          const title=[record.courBeginTime?.slice(0,10),record.letiNumber?'第 '+record.letiNumber+' 节':record.subjName].filter(Boolean).join(' · ')||'课堂录播';
          const sub=[record.courBeginTime?.slice(11,16),record.courEndTime?.slice(11,16)].filter(Boolean).join('–');
          infoRow(box,title,[sub,record.clroName,record.open?'':'未开放'].filter(Boolean).join(' · '),'film',async()=>{
            if(!record.open)return;
            if(box.dataset.playing)return;
            box.dataset.playing='true';
            try{await call('playRecording',{...args,recording:record.id,title});}finally{delete box.dataset.playing;}
          });
          box.lastChild.disabled=!record.open;box.lastChild.dataset.recording=args.tool+'/'+record.id;
        }
      };
    });
  }
  loading(main,async store=>{
    const names=await courseFileNames(r.c,store);
    if(names.error)throw names.error;
    const shown=names.videos;
    return host=>{
      section(host,'视频文件',shown.length);
      if(!shown.length){empty(host,'本课程没有可访问的视频文件。');return;}
      const box=el('div','box');host.append(box);shown.forEach(f=>fileRow(box,r.c,f,'film'));
    };
  });
}
function fileRow(box,course,file,glyph='file'){
  const note=[size(file.size),file.locked_for_user?'已锁定':'预览与下载'].filter(Boolean).join(' · ');
  const row=infoRow(box,fileName(file),note,glyph,()=>openFile(course,file.id));
  row.dataset.file=file.id;row.disabled=!!file.locked_for_user;
}
function desktopCourseFiles(r){
  const course=r.c,user=state.user,sectionHost=el('section');
  main.append(sectionHost);
  const head=el('div','group-head'),label=el('h2','','本地课程文件');
  const add=button('添加文件',importFiles,'text-btn');
  head.append(label,add);
  const list=el('div'),status=el('p','half-note');status.hidden=true;status.setAttribute('role','status');
  sectionHost.append(head,status,list);
  let sequence=0;
  const visible=()=>sectionHost.isConnected&&state.user===user;
  async function read(){
    const attempt=++sequence;
    const rows=await call('localCourseFiles',{course,user});
    if(!visible()||attempt!==sequence)return false;
    return updateSection(list,host=>{
      if(!rows.length){empty(host,'暂未添加本地文件，可一次选择多个文件。');return;}
      const box=el('div','box');host.append(box);
      rows.sort((a,b)=>M.compareNames(a.name,b.name));
      for(const file of rows){
        const row=infoRow(box,file.name,size(file.size),'file',()=>call('localCourseFile',{...file,course,user,courseName:courseName(course)}));
        row.dataset.localFile=file.name;
      }
    });
  }
  async function importFiles(){
    if(add.disabled)return;
    add.disabled=true;status.hidden=false;status.className='busy-label';status.textContent='正在选择或导入文件…';
    try{
      const {added,existing,failures}=await call('localCourseImport',{course,user});
      if(!visible())return;
      await read();
      const parts=[];
      if(added)parts.push('已添加 '+added+' 个文件');
      if(existing)parts.push(existing+' 个相同文件已在资料库中');
      if(failures.length)parts.push('导入失败：'+failures.join('、'));
      status.textContent=parts.join(' · ');status.hidden=!parts.length;
    }catch(e){status.textContent=e.message;}
    finally{add.disabled=false;status.className='half-note';}
  }
  pageReaders.push(read);
  list.append(el('p','busy-label','正在读取本地资料…'));
  read().catch(e=>{if(visible())list.replaceChildren(el('p','error',e.message));});
}
function courseFiles(r){
  if(state.platform==='desktop'){desktopCourseFiles(r);section(main,'Canvas 课程文件');}
  function navigate(trail){r.folderTrail=trail;render();}
  function breadcrumbs(host,trail){
    const nav=el('nav','folder-path');nav.setAttribute('aria-label','文件夹路径');
    const parts=[{name:'课程文件'},...trail];
    parts.forEach((part,i)=>{
      if(i){const slash=el('span','path-divider','/');slash.setAttribute('aria-hidden','true');nav.append(slash);}
      if(i===parts.length-1){
        const label=el('span','',part.name);label.setAttribute('aria-current','location');nav.append(label);
      }else{
        const link=button(part.name,()=>navigate(trail.slice(0,i)),'text-btn');
        link.dataset.folder=part.id??'root';nav.append(link);
      }
    });
    host.append(nav);
  }
  loading(main,async store=>{
    const [folders,names]=await Promise.all([
      api('courses/'+r.c+'/folders',true,store),
      courseFileNames(r.c,store)
    ]);
    const {folder,trail,children}=M.courseFolder(folders,r.folderTrail||[]);
    let files=[];
    if(folder)files=names.error?
      (await api('folders/'+folder.id+'/files',true,names.scoped)).filter(f=>!f.hidden_for_user).sort(byFileName):
      (names.byFolder.get(String(folder.id))||[]);
    return host=>{
      r.folderTrail=trail;breadcrumbs(host,trail);
      if(!children.length && !files.length){empty(host,folder?'此文件夹为空。':'本课程没有可访问的文件夹。');return;}
      const box=el('div','box');host.append(box);
      for(const child of children){
        const row=infoRow(box,child.name,child.locked_for_user?'已锁定':'','folder',()=>navigate([...trail,{id:child.id,name:child.name}]));
        row.dataset.folder=child.id;row.disabled=!!child.locked_for_user;
      }
      files.forEach(f=>fileRow(box,r.c,f));
    };
  },host=>breadcrumbs(host,r.folderTrail||[]));
}
function size(n){return n==null||n<0?'':n<1024?n+' B':n<1048576?(n/1024).toFixed(0)+' KB':(n/1048576).toFixed(1)+' MB';}
async function openFile(c,id){
  const indicator=el('div','file-opening busy-label','正在打开文件…');
  if(state.platform==='android'){indicator.setAttribute('role','status');main.append(indicator);}
  try{return await call('file',{course:Number(c),courseName:courseName(c),id:Number(id)});}
  finally{indicator.remove();}
}
function openWeb(address,name,course=current().c){
  const url=new URL(address,'https://oc.sjtu.edu.cn');if(url.protocol!=='https:')throw Error('仅支持 HTTPS 网页');
  return call('web',{url:url.href,name,...(course?{course,courseName:courseName(course)}:{})});
}
// Copy text and presentation elements only. The bridge is never exposed to course HTML or frames.
function article(raw,c,canonical){
  const source=new DOMParser().parseFromString(raw,'text/html'),out=el('div','box article');
  const safe=new Set('p div span strong em b i u del sup sub ul ol li h1 h2 h3 h4 pre code br blockquote table thead tbody tr th td hr'.split(' '));
  function append(parent,n){
    if(n.nodeType===Node.TEXT_NODE){parent.append(document.createTextNode(n.textContent));return;}
    if(n.nodeType!==Node.ELEMENT_NODE)return;
    const tag=n.tagName.toLowerCase();
    if(['style','script','form','object','svg'].includes(tag))return;
    if(['a','img','iframe','video','audio','source'].includes(tag)){
      const ref=n.getAttribute('data-api-endpoint')||n.getAttribute('href')||n.getAttribute('src');
      if(!ref)return;
      let url;try{url=new URL(ref,canonical||'https://oc.sjtu.edu.cn/');}catch(e){return;}
      if(url.protocol!=='https:')return;
      const id=url.origin==='https://oc.sjtu.edu.cn' && url.pathname.match(/\/files\/(\d+)(?:\/|$)/);
      const label=n.textContent.trim()||n.getAttribute('alt')||n.getAttribute('title')||(tag==='img'?'查看图片':'打开附件');
      const target=id?id[1]:new URL(n.getAttribute('href')||url.href,canonical).href;
      const link=button(label,()=>id?openFile(c,target):openWeb(target,label),'text-btn');link.dataset.target=target;parent.append(link);return;
    }
    const child=safe.has(tag)?el(tag):parent;if(child!==parent)parent.append(child);
    n.childNodes.forEach(x=>append(child,x));
  }
  source.body.childNodes.forEach(x=>append(out,x));return out;
}
function assignmentPage(r){
  loading(main,async store=>{
    const a=await api('courses/'+r.c+'/assignments/'+r.a+'?include[]=submission',false,store);
    return host=>{
      const material=el('div');material.dataset.chatMaterial='';host.append(material);
      const submission=webWorkspace?el('section','workspace-panel assignment-submission'):host;
      if(webWorkspace){host.classList.add('workspace-assignment');host.append(submission);}
      heading(material,a.name,courseName(r.c));material.append(chip(M.deadline(a),a),el('p','half-note',(a.due_at?'截止时间':a.lock_at?'可提交至':'截止时间')+' · '+exact(M.deadline(a))));
      section(material,'作业内容');if(a.description)material.append(article(a.description,r.c,a.html_url));else empty(material,'老师未填写作业说明。');
      if(a.attachments?.length){section(material,'相关文件',a.attachments.length);const box=el('div','box');material.append(box);a.attachments.forEach(f=>infoRow(box,f.display_name||f.filename,size(f.size),'file',()=>openFile(r.c,f.id)).dataset.file=f.id);}
      const sub=a.submission||{},status=M.submissionStatus(a);section(submission,'我的提交');
      submission.append(el('p','half-note',status==='已提交'&&sub.submitted_at?status+' · '+exact(sub.submitted_at):status));
      const scores=el('div','box');gradeRow(scores,'作业评分','',M.assignmentScore(a));submission.append(scores);
      if(sub.attachments?.length){const box=el('div','box');submission.append(box);sub.attachments.forEach(f=>infoRow(box,f.display_name||f.filename,'已提交附件','file',()=>openFile(r.c,f.id)).dataset.file=f.id);}
      if(state.browserDirect && a.submission_types?.includes('online_upload') && !a.locked_for_user)submission.append(el('p','half-note','请在 Canvas 作业原页提交附件。'));
      else if(a.submission_types?.includes('online_upload') && !a.locked_for_user){
        const formats=(a.allowed_extensions||[]).join('、');
        if(formats)submission.append(el('p','hint','接受格式 · '+formats));
        const zone=el('div');zone.dataset.upload=a.name;submission.append(zone);
      }else submission.append(el('p','hint',a.locked_for_user?'该作业当前已锁定。':'该作业未开放文件提交。'));
      if(a.html_url){const link=button('在 Canvas 中打开作业',()=>openWeb(a.html_url,a.name),'text-btn');link.dataset.target=a.html_url;submission.append(link);}
      const controls=submission.querySelector('[data-upload]');
      if(controls)return ()=>attachmentControls(controls,r,a.name);
    };
  });
}
async function attachmentControls(zone,r,title){
  try{
    const files=await call('files');if(!zone.isConnected)return;sharedFiles=files;
    const box=el('div','box');
    sharedFiles.forEach(f=>{
      const row=el('div','filename');row.append(el('span','',f.name),button('移除',async()=>{await call('removeFile',{key:f.key});attachmentControls(zone,r,title);},'text-btn'));box.append(row);
    });
    const actions=el('div','actions');
    actions.append(button('选择文件',async()=>{await call('pick');attachmentControls(zone,r,title);}));
    if(sharedFiles.length){const submit=button('提交作业',async()=>{
      const names=sharedFiles.map(f=>f.name).join('、');
      if(!await ask('提交到「'+title+'」？',names,'确认提交'))return;
      submit.disabled=true;submit.textContent='正在上传…';
      try{
        await call('submit',{course:r.c,assignment:r.a});
        for(const key of cache.keys())if(!key.startsWith('file-names/')&&!/^Lcourses\/\d+\/folders$/.test(key))cache.delete(key);
        toast('Canvas 已确认收到提交');render();
      }
      catch(e){toast(e.message+'。请刷新核对提交记录后再重试。');submit.disabled=false;submit.textContent='提交作业';}
    },'btn primary');actions.append(submit);}
    zone.replaceChildren(box,actions);
  }catch(e){toast(e.message);}
}
function sharePage(){
  heading(main,'选择提交作业','接收文件');
  loading(main,async store=>{const files=await call('files');const {courses,active}=await allCourses(store);return host=>{
    if(!files.length){empty(host,'没有可提交的文件。','选择文件',async()=>{await call('pick');render();});return;}
    host.append(el('p','hint',files.map(f=>f.name).join('、')));section(host,'选择课程');
    const box=el('div','box');host.append(box);courses.filter(c=>active.has(c.id)).forEach(c=>infoRow(box,c.name,'查看作业','book',()=>go('course',{c:c.id})));
  };});
}
function weekStrip(host,date,select){
  const week=M.monday(date),today=M.dateKey(),strip=el('div','weekstrip');
  for(let i=0;i<7;i++){
    const d=M.add(week,i),b=button('',()=>select(d),'day');
    b.classList.toggle('sel',d===date);b.classList.toggle('today',d===today);b.setAttribute('aria-label',d);b.setAttribute('aria-pressed',String(d===date));
    b.append(el('small','','一二三四五六日'[i]),el('strong','num',String(Number(d.slice(-2)))));strip.append(b);
  }host.append(strip);
}
function schedule(r){
  const date=r.date||M.dateKey(),mon=M.monday(date);
  const thisWeek=mon===M.monday(M.dateKey());
  heading(main,r.only?'当日日程':thisWeek?'本周日程':'周日程',r.only?date:mon+' 至 '+M.add(mon,6));
  function selectDay(day){r.date=day;r.only=true;render();}
  const controls=el('div','week-controls');
  function move(d){r.date=d;r.only=false;render();}
  const dateInput=el('input');dateInput.type='date';dateInput.value=date;dateInput.setAttribute('aria-label','跳转日期');
  dateInput.addEventListener('change',()=>{if(dateInput.value)move(dateInput.value);});
  controls.append(ib('上一周','back',()=>move(M.add(date,-7))),dateInput,button('本周',()=>move(M.dateKey()),'text-btn'),ib('下一周','next',()=>move(M.add(date,7))));
  if(r.only)controls.append(button('显示整周',()=>move(date),'text-btn'));
  main.append(controls);
  if(r.only)weekStrip(main,date,selectDay);
  calendarControls(main,date);
  lessonSection(main,date,!r.only,true,selectDay);
  main.append(button('教学校历与学期起点',()=>go('anchors'),'text-btn'));
}
function clockMinute(timestamp){const d=new Date(Date.parse(timestamp)+8*3600000);return d.getUTCHours()*60+d.getUTCMinutes();}
async function calendarWeek(date,store=cache){
  const mon=M.monday(date),end=M.add(mon,6);
  const {courses}=await allCourses(store);
  const events=[];
  // Canvas accepts at most ten contexts in a calendar request.
  for(let i=0;i<courses.length;i+=10){
    const contexts=courses.slice(i,i+10).map(c=>'context_codes[]=course_'+c.id).join('&');
    const rows=await api('calendar_events?type=event&start_date='+mon+'&end_date='+end+'&'+contexts,true,store);
    for(const x of rows){
      if(!x.start_at)continue;
      const from=M.dateKey(x.start_at),to=x.end_at?M.dateKey(x.end_at):from,c=courses.find(c=>'course_'+c.id===x.context_code);
      for(let key=from<mon?mon:from;key<=to&&key<=end;key=M.add(key,1)){
        const startMinute=key===from?clockMinute(x.start_at):0;
        const endMinute=key<to?1440:x.end_at?clockMinute(x.end_at):null;
        if(key>from&&endMinute===0)continue;
        events.push({id:x.id,date:key,time:x.all_day?'全天':M.clockLabel(startMinute)+(endMinute>startMinute?'–'+M.clockLabel(endMinute):''),sort:startMinute,
          startMinute:x.all_day?null:startMinute,endMinute:x.all_day?null:endMinute,
          title:x.title||c?.name||'课程日程',room:x.location_name||x.location_address||'',teacher:c?teachers(c):'',course:c?.id,source:'Canvas 课程日历',url:x.html_url});
      }
    }
  }
  return events;
}
function lessonIdentity(e){return JSON.stringify([e.id,e.course,e.url,e.section,e.code,e.term,e.weeks,e.adjusted]);}
function agendaCardText(card,event,time){
  card.append(el('strong','',event.title),el('span','event-time',time));
  if(event.room)card.append(el('small','event-place',event.room));
  if(event.teacher)card.append(el('small','event-teacher',event.teacher));
  if(event.seat)card.append(el('small','event-seat','座位 '+event.seat));
}
function agendaCard(event,time){
  const card=button('',()=>go('lesson',{event}),'agenda-card');
  card.dataset.lesson=lessonIdentity(event);
  const course=Array.isArray(event.periods)||event.kind==='course';
  const exam=event.kind==='exam';
  card.classList.add(exam?'agenda-exam':course?'agenda-course':'agenda-general');
  card.title=[exam?'考试':course?'课程':'普通日程',event.title,event.date,time,event.room,event.seat&&'座位 '+event.seat,event.teacher].filter(Boolean).join('，');
  card.setAttribute('aria-label',card.title);
  agendaCardText(card,event,time);
  return card;
}
function agendaCardMinutes(events){
  if(!events.length)return new Map();
  // Measure at the narrowest lane so wrapped text fits even when events overlap.
  const measure=el('div','agenda-scroll agenda-measure'),hour=el('div','agenda-measure-hour');
  measure.setAttribute('aria-hidden','true');
  measure.append(hour);
  const cards=events.map(event=>{
    const card=el('div','agenda-card day-event');
    agendaCardText(card,event,'00:00–00:00');
    measure.append(card);
    return card;
  });
  document.body.append(measure);
  const hourHeight=hour.getBoundingClientRect().height;
  const minutes=new Map(events.map((event,i)=>[event,Math.ceil(cards[i].getBoundingClientRect().height*60/hourHeight)]));
  measure.remove();
  return minutes;
}
function timeline(host,date,week,events,selectDay){
  const first=week?M.monday(date):date;
  const cardMinutes=agendaCardMinutes(events.filter(e=>e.periods?.length||Number.isFinite(e.startMinute)));
  const days=Array.from({length:week?7:1},(_,i)=>{
    const key=M.add(first,i),day=M.dayTimeline(events.filter(e=>e.date===key),cardMinutes);
    return {...day,key,lanes:day.blocks.reduce((n,b)=>Math.max(n,b.columns),1)};
  });
  if(events.length){
    const key=el('div','agenda-legend');
    key.append(el('span','agenda-course','课程'));
    if(events.some(event=>event.kind==='exam'))key.append(el('span','agenda-exam','考试'));
    key.append(el('span','agenda-general','普通日程'));host.append(key);
  }
  const view=el('div','agenda-scroll'),grid=el('div','agenda-grid');
  view.tabIndex=0;view.setAttribute('role','region');view.setAttribute('aria-label',week?'一周日程时间线':'当日时间线');
  grid.style.gridTemplateColumns='var(--clock-gutter) '+days.map(d=>'minmax(0,'+d.lanes+'fr)').join(' ');
  grid.style.minWidth='calc(var(--clock-gutter) + '+days.reduce((n,d)=>n+d.lanes,0)+' * var(--agenda-lane-width))';
  if(week){
    grid.append(el('div','agenda-gutter agenda-week-head','时间'));
    for(const day of days){
      const head=button('',()=>selectDay(day.key),'agenda-week-head');
      const stamp=el('time','',day.key.slice(5).replace('-','/'));stamp.dateTime=day.key;
      head.append(el('strong','','周'+'一二三四五六日'[M.weekday(day.key)]),stamp);
      head.setAttribute('aria-label','查看 '+day.key+' 日程');
      if(day.key===M.dateKey())head.setAttribute('aria-current','date');
      grid.append(head);
    }
  }
  if(days.some(d=>d.other.length)){
    grid.append(el('div','agenda-gutter agenda-other-label','其他'));
    for(const day of days){
      const cell=el('div','agenda-other');
      for(const e of day.other)cell.append(agendaCard(e,e.time));
      grid.append(cell);
    }
  }
  const clock=el('div','agenda-gutter agenda-clock');
  for(let h=6;h<=23;h++){
    const tick=el('time','day-hour',String(h).padStart(2,'0')+':00');
    tick.style.top=((h-6)/17*100)+'%';clock.append(tick);
  }
  grid.append(clock);
  for(const day of days){
    const track=el('div','day-tracks');track.dataset.date=day.key;
    for(const b of day.blocks){
      const card=agendaCard(b.event,b.label),duration=b.displayEnd-b.displayStart;
      card.classList.add('day-event');
      card.style.top=(b.displayStart-360)/1020*100+'%';card.style.height=duration/1020*100+'%';
      card.style.left=b.column/b.columns*100+'%';card.style.width=100/b.columns+'%';
      // The accent line marks the exact interval even for one-minute appointments.
      card.style.setProperty('--interval-top',((b.start-b.displayStart)/duration*100)+'%');
      card.style.setProperty('--interval-height',((b.end-b.start)/duration*100)+'%');
      track.append(card);
    }
    grid.append(track);
  }
  view.append(grid);host.append(view);
}
function calendarControls(host,date){
  const tools=el('div','agenda-tools');host.append(tools);
  if(!state.connected && !(state.browserDirect && state.user))return;
  const first=M.monday(date),owner=state.user;
  const automatic=state.browserDirect||state.platform!=='web'||state.authMode==='localWindow';
  tools.append(button('添加日程',()=>editEvent(date),'text-btn'));
  const status=el('small','half-note');status.hidden=true;tools.append(status);
  let pending=null,lastAttempt=0,needsLogin=false,connecting=false;
  const reads=campusReads;
  const active=()=>tools.isConnected&&state.user===owner&&reads===campusReads;
  function storeWeek(start,rows){
    const entries=M.campusEvents(rows,start,M.add(start,6)),weeks=stored('campusWeeks',{}),previous=weeks[start];
    if(JSON.stringify(previous)===JSON.stringify(entries))return false;
    weeks[start]=entries;save('campusWeeks',weeks);
    return academicViews.map(paint=>paint()).some(Boolean);
  }
  function accept(rows){
    if(!active())return false;
    if(!Array.isArray(rows))throw Error('已取消交我办登录');
    needsLogin=false;status.hidden=true;
    return storeWeek(first,rows);
  }
  function readWeek(){
    if(pending)return pending;
    let read=reads.get(first);
    if(!read){
      read=call('campusEvents',{start:first}).finally(()=>reads.delete(first));
      reads.set(first,read);
    }
    lastAttempt=Date.now();
    pending=read.then(accept).catch(error=>{
      if(!active())return false;
      needsLogin=schoolLoginRequired(error);
      status.textContent=needsLogin?'交我办日程需要登录，点击「刷新」继续。':'交我办日程暂未更新，可点击「刷新」重试。';
      status.hidden=false;throw error;
    }).finally(()=>{pending=null;});
    return pending;
  }
  pageReaders.push(async store=>{
    if(!automatic){
      store.imports.set('交我办日程',()=>importCampusWeek(owner,first,storeWeek,active));
      return false;
    }
    if(!needsLogin||pending){
      try{return await readWeek();}
      catch(error){if(!needsLogin||!active())throw error;}
    }
    connecting=true;
    store.recoveries.push(async()=>{
      try{
        if(!active())return false;
        lastAttempt=Date.now();
        return accept(await call('campusConnect',{start:first}));
      }finally{connecting=false;}
    });
    return false;
  });
  if(automatic){
    campusForeground=()=>{
      if(!connecting&&Date.now()-lastAttempt>=5*60000)readWeek().catch(()=>{});
    };
    readWeek().catch(()=>{});
  }
}
async function importCampusWeek(owner,first,onImport,active){
  const response=await fetch('/web/campus-export.js');
  if(!response.ok)throw Error('日程导入工具无法载入');
  const code=(await response.text()).replace('__SELECTED_MONDAY__',first);
  if(!active())return;
  const dialog=el('dialog','agenda-editor'),body=el('div'),link=el('a','text-btn','导出一周日程');
  link.href='javascript:'+encodeURIComponent(code);link.draggable=true;
  link.onclick=e=>{e.preventDefault();toast('将此链接拖到书签栏，在交大日历页面使用');};
  const open=el('a','text-btn','打开交大日历');open.href='https://calendar.sjtu.edu.cn/ui/calendar';open.target='_blank';open.rel='noopener noreferrer';
  const input=el('input');input.type='file';input.accept='.json';input.setAttribute('aria-label','导入交我办日程文件');
  const feedback=el('p','half-note');
  input.onchange=async()=>{
    try{
      const file=input.files[0];if(!file)return;
      if(file.size>4*1024*1024)throw Error('日程文件过大');
      const data=JSON.parse(await file.text());
      if(data.format!=='sjtu-calendar-week-1'||!/^\d{4}-\d\d-\d\d$/.test(data.first)||M.monday(data.first)!==data.first||!Array.isArray(data.rows)||data.rows.some(r=>!r||typeof r!=='object'))throw Error('请选择交大日历导出的周日程文件');
      if(owner!==state.user||!active()){dialog.close();return;}
      onImport(data.first,data.rows);dialog.close();toast('已导入 '+data.first+' 这一周的交我办日程');
    }catch(e){feedback.textContent=e.message;}
  };
  body.append(el('h2','','导入交我办日程'),el('p','','将「导出一周日程」拖到书签栏。在交大日历登录后点击书签，输入本周周一（'+first+'），再选择下载的文件。'),link,open,input,feedback,button('关闭',()=>dialog.close()));
  dialog.append(body);document.body.append(dialog);
  await new Promise(resolve=>{dialog.onclose=resolve;dialog.showModal();});
  dialog.remove();
}

function readPersonalEvents(key){
  const raw=localStorage.getItem(key);
  if(raw===null)return [];
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows))throw Error('个人日程格式错误');
  return rows;
}
function personalEvents(){
  try{return readPersonalEvents('u'+state.user+'personalEvents');}catch(_){return [];}
}
function updatePersonalEvents(owner,change){
  const key='u'+owner+'personalEvents';
  function write(){
    if(owner!==state.user)throw Error('当前账号已切换');
    let rows;
    try{rows=readPersonalEvents(key);}catch(_){throw Error('无法读取已保存的日程，请稍后重试');}
    const next=change(rows);
    if(!next)return;
    try{localStorage.setItem(key,JSON.stringify(next));}catch(_){throw Error('无法保存日程，请检查本机存储空间后重试');}
  }
  // Android loads its bundled app from a file origin in a single WebView.
  if(location.protocol==='http:'||location.protocol==='https:'){
    if(navigator.locks)return navigator.locks.request(key,write);
  }
  return write();
}
function editEvent(date,existing){
  const owner=state.user,d=el('dialog','agenda-editor agenda-event-editor'),form=el('form');
  const title=el('h2','',existing?'编辑日程':'添加日程'),list=el('div','agenda-event-list');
  const actions=el('footer'),ok=el('button','btn primary','保存'),error=el('p','error');
  d.setAttribute('aria-label',title.textContent);error.setAttribute('role','alert');error.hidden=true;ok.type='submit';
  form.append(title,list);
  function renumber(){
    const count=list.children.length;
    Array.from(list.children).forEach((entry,index)=>{
      entry.querySelector('legend').textContent='日程 '+(index+1);
      entry.querySelector('.agenda-remove').hidden=count===1;
    });
    ok.textContent=count===1?'保存':'保存 '+count+' 条日程';
  }
  function addEntry(values,before=null){
    const entry=el('fieldset','agenda-event-entry');
    if(!existing)entry.append(el('legend'));
    function field(key,label,type,value,required=true){
      const row=el('label',type==='time'?'agenda-time-field':'',label),input=el('input','field');
      input.name=key;input.type=type;input.value=value;input.required=required;
      row.append(input);entry.append(row);return input;
    }
    const name=field('title','日程名称','text',values.title||'');name.maxLength=160;
    const day=field('date','日期','date',values.date);
    const start=field('start','开始时间','time',values.start??'09:00');
    const end=field('end','结束时间','time',values.end??'10:00');
    const room=field('room','地点','text',values.room||'',false);
    name.oninput=()=>name.setCustomValidity('');
    start.oninput=end.oninput=()=>end.setCustomValidity('');
    list.insertBefore(entry,before);
    if(!existing){
      const tools=el('div','agenda-entry-tools');
      const copy=button('复制',()=>{
        const duplicate=addEntry({title:name.value,date:day.value,start:start.value,end:end.value,room:room.value},entry.nextElementSibling);
        duplicate.elements.date.focus();
      },'text-btn');
      const remove=button('移除',()=>{
        const neighbour=entry.nextElementSibling||entry.previousElementSibling;
        if(!neighbour)return;
        entry.remove();renumber();neighbour.elements.title.focus();
      },'text-btn agenda-remove');
      tools.append(copy,remove);entry.append(tools);renumber();
    }
    return entry;
  }
  const first=addEntry(existing?{...existing,date,start:M.clockLabel(existing.startMinute),end:M.clockLabel(existing.endMinute)}:{date});
  if(!existing)form.append(button('再添加一条',()=>{
    const entry=addEntry({date:list.lastElementChild.elements.date.value||date});entry.elements.title.focus();
  },'btn agenda-add'));
  actions.append(button('取消',()=>d.close()),ok);form.append(error,actions);d.append(form);document.body.append(d);
  d.onclose=()=>d.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(ok.disabled)return;
    if(owner!==state.user){d.close();return;}
    error.hidden=true;
    const items=[];
    for(const entry of list.children){
      const {title,date,start,end,room}=entry.elements;
      if(!title.value.trim()){title.setCustomValidity('请输入日程名称');title.reportValidity();return;}
      if(end.value<=start.value){end.setCustomValidity('结束时间须晚于开始时间');end.reportValidity();return;}
      const startMinute=M.minutes(start.value);
      const id=existing?.id||'personal/'+Date.now()+'-'+Math.random().toString(36).slice(2);
      items.push({id,title:title.value.trim(),date:date.value,room:room.value.trim(),source:'个人日程',
        time:start.value+'–'+end.value,startMinute,endMinute:M.minutes(end.value),sort:startMinute});
    }
    ok.disabled=true;
    try{
      await updatePersonalEvents(owner,rows=>{
        if(!d.open)return;
        if(!existing)return rows.concat(items);
        if(!rows.some(row=>row.id===existing.id))throw Error('这条日程已被删除');
        return rows.map(row=>row.id===existing.id?items[0]:row);
      });
    }catch(failure){
      if(owner!==state.user){d.close();return;}
      error.textContent=failure.message;error.hidden=false;ok.disabled=false;return;
    }
    if(!d.open)return;
    d.close();
    if(existing)current().event=items[0];
    render();toast(items.length===1?'日程已保存':'已保存 '+items.length+' 条日程');
  };
  d.showModal();first.elements.title.focus();
}

function lessonSection(host,date,week,schedulePage=false,selectDay){
  const zone=el('div');host.append(zone);
  let remote=[],problem='',sequence=0;
  const paint=()=>updateSection(zone,content=>{
    const terms=stored('terms',{}),anchors=stored('anchors',{});
    const local=M.eventsForWeek(terms,anchors,date);
    const first=M.monday(date),last=M.add(first,6);
    const exams=[...new Map(Object.values(stored('schoolExams',{})).flat().map(event=>[event.id,event])).values()];
    const campus=M.campusExtras(stored('campusWeeks',{})[first]||[],local,terms,anchors,exams);
    const extras=[...personalEvents(),...exams,...campus];
    const all=[...local,...remote,...extras].filter(x=>week?(x.date>=first&&x.date<=last):x.date===date).sort((a,b)=>a.date.localeCompare(b.date)||a.sort-b.sort);
    if(!all.length && schedulePage){
      const linked=stored('scheduleAt','');
      empty(content,linked?'这段时间没有日程。':'这段时间还没有日程。点击「刷新」可读取课程安排。');
    }
    timeline(content,date,week,all,selectDay);
    if(problem)content.append(el('p','half-note','Canvas 课程日历读取失败 · '+problem));
    if(Object.keys(terms).some(k=>terms[k].lessons.length && !(anchors[k]||terms[k].start||M.starts[k])))
      content.append(button('有学期缺少第一周日期，点击补全',()=>go('anchors'),'text-btn'));
    if(schedulePage && stored('scheduleAt','')){
      const note=el('p','half-note','教务上次同步 · '+exact(stored('scheduleAt','')));
      note.dataset.syncTime='';content.append(note);
    }
  });
  academicViews.push(paint);paint();
  const ticket=version;
  async function readCalendar(store,refresh){
    const attempt=++sequence;
    try{
      const events=await calendarWeek(date,store);
      if(ticket!==version||attempt!==sequence)return false;
      remote=events;problem='';return paint();
    }catch(e){
      if(ticket!==version||attempt!==sequence)return false;
      if(refresh)throw Error('Canvas 课程日历 · '+e.message);
      problem=e.message;return paint();
    }
  }
  if(state.connected){pageReaders.push(store=>readCalendar(store,true));readCalendar(cache,false);}
  const cachedTerms=stored('terms',{});
  const missing=M.termsForDates(date,week,cachedTerms,stored('anchors',{})).filter(k=>!cachedTerms[k]);
  if(missing.length&&(academicActive||stored('scheduleAt',''))){
    const revision=scheduleRevision,epoch=portalEpoch;
    const active=()=>ticket===version&&epoch===portalEpoch&&revision===scheduleRevision&&!syncing;
    readSchoolTerms(missing,active).then(()=>{if(ticket===version)paint();}).catch(()=>{});
  }
  if(!resumingAcademic&&(academicActive||stored('scheduleAt',''))){
    const cached=stored('schoolExams',{}),epoch=portalEpoch;
    const keys=M.termsForDates(date,week,cachedTerms,stored('anchors',{})).filter(key=>!cached[key]);
    const active=()=>ticket===version&&epoch===portalEpoch&&!syncing;
    if(keys.length)readSchoolExams(keys,active).catch(()=>{}).then(()=>{if(active())paint();});
  }
  schoolReader(async(active,live)=>{
    const keys=M.termsForDates(date,week,stored('terms',{}),stored('anchors',{}));
    const results=await Promise.allSettled([readSchoolTerms(keys,active,live),readSchoolExams(keys,active,live)]);
    if(!active())return false;
    const changed=paint(),failed=results.filter(result=>result.status==='rejected');
    const failure=failed.find(result=>schoolLoginRequired(result.reason))||failed[0];
    if(failure)throw failure.reason;
    return changed;
  });
}

function lessonPage(r){
  const original=r.event,zone=el('div');main.append(zone);
  const show=e=>updateSection(zone,host=>{
    if(!e){empty(host,'这项日程已从当天移除。');return;}
    heading(host,e.title,e.source||e.term);
    const box=el('div','box');host.append(box);
    const teachingTimes=e.periods?.length?M.dayTimeline([e]).blocks.map(b=>b.label).join('、'):'';
    for(const [k,v] of [['日期',e.date+(e.adjusted?'（校历调课）':'')],['时间',teachingTimes||e.time],['节次',teachingTimes?e.time:''],
      [e.kind==='exam'?'考场':'地点',e.room||'未提供'],['座位号',e.seat],['考试名称',e.examName],['考试方式',e.examMethod],['备注',e.note],
      ['授课教师',e.teacher||(e.source?'':'未提供')],['教学班',e.section],['教学周',e.weeks]]){
      if(!v)continue;const row=el('div','row-field');row.append(el('span','sub',k),el('strong','',v));box.append(row);
    }
    const c=courses.find(c=>c.id===e.course)||courses.find(c=>(c.name===e.title || (e.section && c.course_code===e.section)) && (!e.term||M.termName(M.termKey(c.term?.name))===e.term));
    if(c && state.connected)host.append(button('打开 Canvas 课程',()=>go('course',{c:c.id}),'text-btn'));
    if(e.url)host.append(button('打开课程日历事件',()=>openWeb(e.url,e.title,c?.id||e.course),'text-btn'));
  });
  show(original);
  function present(events){
    const matches=events.filter(e=>e.date===original.date && (original.id!=null?e.id===original.id:
      original.url?e.url===original.url:original.section?e.section===original.section:e.title===original.title&&e.term===original.term));
    const event=matches.find(e=>e.time===original.time)||(matches.length===1?matches[0]:null);
    if(event)r.event=event;
    return show(event);
  }
  if(original.source==='个人日程'){
    const owner=state.user;
    main.append(button('编辑日程',()=>editEvent(original.date,original)),button('删除日程',async()=>{
      if(await ask('删除这项日程？',original.title,'删除')){
        await updatePersonalEvents(owner,rows=>rows.filter(e=>e.id!==original.id));window.back();
      }
    },'text-btn'));return;
  }
  if(original.source==='交我办日程')return;
  if(original.examTerm){
    main.append(button('打开教学信息服务网',()=>openWeb('https://i.sjtu.edu.cn/kwgl/kscx_cxXsksxxIndex.html?gnmkdm=N358105','考试信息查询'),'text-btn'));
    schoolReader(async(active,live)=>{
      await readSchoolExams([original.examTerm],active,live);
      return active()&&present(stored('schoolExams',{})[original.examTerm]||[]);
    });
    return;
  }
  if(original.source){
    pageReaders.push(async(store,active)=>{
      const events=await calendarWeek(original.date,store);
      return active()&&present(events);
    });
  }else{
    schoolReader(async(active,live)=>{
      await readSchoolTerms([M.termKey(original.term)],active,live);
      return active()&&present(M.eventsForWeek(stored('terms',{}),stored('anchors',{}),original.date));
    });
  }
}
let syncing=false, syncMessage='', syncError='', syncKind='';
function paintSync(){
  const box=document.querySelector('#portal-feedback');
  if(!box)return;
  box.replaceChildren();
  if(syncMessage)box.append(el('div','loading',syncMessage));
  else if(resumingAcademic)box.append(el('div','loading','正在检查教务登录状态…'));
  else if(syncError && (current().page===syncKind || ['home','settings','anchors'].includes(current().page))){
    box.append(el('p','error',syncError));
  }
}
function syncStatus(message){syncMessage=message;paintSync();}
function termData(data){
  const start=String(data.start||'').slice(0,10);
  return {lessons:data.lessons,start:/^\d{4}-\d{2}-\d{2}$/.test(start)&&M.weekday(start)===0?start:''};
}
function schoolLoginRequired(error){
  return /需要(?:重新)?登录|请(?:先|重新)?登录|请.*完成.*登录|(?:会话|登录)已过期|请先连接(?:当前账号的教务会话|交我办日程)|请重新关联/.test(error.message);
}
function schoolReader(read,kind='schedule'){
  if(state.browserDirect&&state.academicStatus!=='ready')return;
  pageReaders.push(async(store,visible)=>{
    if(syncing)throw Error('教务正在同步，请稍后再刷新');
    // A user refresh takes ownership of this sync, including any pending sign-in.
    if(resumingAcademic){resumingAcademic=false;portalEpoch++;paintSync();}
    const epoch=portalEpoch;
    const active=()=>visible()&&epoch===portalEpoch;
    try{
      if(state.platform==='web'&&state.authMode!=='localWindow'&&await call('academicImportOnly')){
        if(!active())return false;
        store.imports.set(kind==='grades'?'教务成绩':'教务课表与考试',async()=>{
          if(!active()||!await call('academicLogin',{kind})||!active())return;
          const changed=await read(active,false);
          if(active())toast(changed?'更新完成':'已经是最新版');
        });
        // Apply a file imported on another page without asking to import it again.
        try{return await read(active,false);}
        catch(error){if(/请先导入教务数据|导出文件未包含该学期/.test(error.message))return false;throw error;}
      }
      try{return await read(active,true);}
      catch(error){
        if(state.browserDirect||!active()||!schoolLoginRequired(error))throw error;
        store.recoveries.push(async()=>{
          try{
            if(!active())return false;
            const connected=await call('academicLogin',{kind});
            if(!active())return false;
            if(!connected)throw Error('已取消教务登录');
            return await read(active,true);
          }catch(error){if(!active())return false;throw Error('教务 · '+error.message);}
        });
        return false;
      }
    }catch(error){if(!active())return false;throw Error('教务 · '+error.message);}
  });
}
async function readSchoolTerms(keys,active,live=true){
  const updates={};
  for(const key of keys){
    const [year,part]=key.split('-').map(Number);
    const record=await call('lessons',{year,part,live});
    if(!active())return;
    if(!Array.isArray(record?.lessons))throw Error('课表数据不完整');
    updates[key]=termData(record);
  }
  if(active()){
    scheduleRevision++;academicActive=true;
    save('terms',{...stored('terms',{}),...updates});save('scheduleAt',new Date().toISOString());
  }
}
async function readSchoolExams(keys,active,live=true){
  const epoch=portalEpoch;
  const results=await Promise.allSettled(keys.map(async key=>{
    const [year,part]=key.split('-').map(Number),requestKey=JSON.stringify([epoch,state.user,key,live]);
    let request=examReads.get(requestKey);
    if(!request){
      request=call('exams',{year,part,live}).finally(()=>examReads.delete(requestKey));
      examReads.set(requestKey,request);
    }
    let rows;
    try{rows=await request;}
    catch(error){if(!live&&/请先导入教务数据|导出文件未包含该学期/.test(error.message))return;throw error;}
    if(!active())return;
    if(!Array.isArray(rows))throw Error('考试安排数据不完整');
    save('schoolExams',{...stored('schoolExams',{}),[key]:M.examEvents(rows,key)});
  }));
  const failed=results.find(result=>result.status==='rejected');
  if(failed)throw failed.reason;
}
function academicChanged(){
  if(!state.connected&&!state.browserDirect&&!academicViews.length)render();
  else{academicViews.forEach(paint=>paint());paintSync();}
}
function academicRetryDelay(){return new Promise(resolve=>setTimeout(resolve,1200));}
async function restoreAcademic(retry=true){
  if(resumingAcademic)return;
  const attempt=++portalEpoch,scheduleBefore=scheduleRevision,gradesBefore=gradeRevision;
  const owner=state.user;
  const active=()=>attempt===portalEpoch && state.user===owner && !signedOut();
  resumingAcademic=true;
  try{
    let result;
    for(let round=1;round<=(retry?2:1);round++){
      if(round===2)await academicRetryDelay();
      if(!active())return;
      try{result=await call('resumeAcademic',{round,attempt});}
      catch(error){if(!retry || round===2 || /学号|账号已(?:更改|切换)|账号不同/.test(error.message))return;}
      if(!active() || result?.retryable===false)return;
      if(Array.isArray(result?.term?.lessons) || Array.isArray(result?.grades))break;
      result=null;
    }
    if(!result)return;
    const key=result.year+'-'+result.part,now=new Date().toISOString();
    if(scheduleBefore===scheduleRevision && /^\d{4}-(3|12|16)$/.test(key) && Array.isArray(result.term?.lessons)){
      save('terms',{...stored('terms',{}),[key]:termData(result.term)});save('scheduleAt',now);
      academicActive=true;
    }
    if(gradesBefore===gradeRevision && Array.isArray(result.grades)){
      save('officialGrades',result.grades);save('gradesAt',now);academicActive=true;
    }
    if(Array.isArray(result.term?.exams)){
      save('schoolExams',{...stored('schoolExams',{}),[key]:M.examEvents(result.term.exams,key)});
    }else if(academicActive&&/^\d{4}-(3|12|16)$/.test(key)){
      readSchoolExams([key],active).then(()=>{
        if(active()&&['home','schedule'].includes(current().page))academicChanged();
      }).catch(()=>{});
    }
  }catch(e){/* The manual school sign-in remains available when silent restoration fails. */}
  finally{
    if(attempt===portalEpoch){
      resumingAcademic=false;
      if(['home','schedule','grades','settings','anchors'].includes(current().page))academicChanged();
    }
  }
}
async function readSchoolHistory(active,live,progress,paint){
  const now=M.dateKey(),yr=Number(now.slice(0,4)),mo=Number(now.slice(5,7));
  const academicYear=mo>=9?yr:yr-1;
  const currentTerm=academicYear+'-'+(mo>=9||mo===1?3:mo>=7?16:12);
  const terms={...stored('terms',{})},failures=[];let done=0;
  async function syncTerm(key){
    progress('正在同步 '+M.termName(key)+'…');
    try{
      const [year,part]=key.split('-').map(Number),data=await call('lessons',{year,part,live});
      if(!active())return false;
      terms[key]=termData(data);
      save('terms',terms);done++;academicActive=true;return true;
    }catch(e){
      failures.push(M.termName(key)+' '+e.message);
      if(schoolLoginRequired(e)||(!done&&/权限/.test(e.message)))throw e;
      return false;
    }
  }
  if(await syncTerm(currentTerm)){
    save('scheduleAt',new Date().toISOString());
    progress('正在读取其他学期…');paint();
  }
  if(!active())return;
  const [courseResult,scoreResult]=await Promise.allSettled([state.connected?allCourses():null,call('scores')]);
  if(!active())return;
  const keys=new Set(Object.keys(terms));
  (courseResult.value?.courses||[]).forEach(c=>{const k=M.termKey(c.term?.name);if(k)keys.add(k);});
  const scores=scoreResult.status==='fulfilled'?scoreResult.value:stored('officialGrades',[]);
  for(const g of scores)if(/^\d{4}$/.test(g.xnm)&&['3','12','16'].includes(String(g.xqm)))keys.add(g.xnm+'-'+g.xqm);
  // Include all three terms in known academic years, even when a term has no Canvas course.
  const years=new Set([academicYear,...[...keys].map(k=>Number(k.split('-')[0]))]);
  const first=Math.min(...years);
  for(let y=first;y<=academicYear;y++)for(const p of [3,12,16])keys.add(y+'-'+p);
  keys.delete(currentTerm);
  for(const key of [...keys].sort(M.compareNames).reverse()){
    if(!active())return;
    await syncTerm(key);
  }
  if(!active())return;
  if(!done)throw Error(failures[0]||'未读取到教务课表');
  save('terms',terms);save('scheduleAt',new Date().toISOString());
  if(scoreResult.status==='fulfilled'){save('officialGrades',scores);save('gradesAt',new Date().toISOString());}
  save('syncErrors',failures);return failures;
}
async function syncPortal(kind){
  if(syncing){toast('正在同步教务数据');return;}
  const attempt=++portalEpoch;
  const active=()=>attempt===portalEpoch;
  resumingAcademic=false;syncing=true;syncKind=kind;syncError='';syncStatus('正在检查教务登录状态…');
  const finish=()=>{if(active() && ['home','schedule','grades','anchors','settings'].includes(current().page))academicChanged();};
  try{
    if(!await call('academicSession',{kind})){
      if(!active())return;
      syncStatus('等待学校登录…');
      if(!await call('academicLogin',{kind}))return;
    }
    if(!active())return;
    syncStatus('正在读取教务数据…');
    if(kind==='grades'){
      const scores=await call('scores');
      if(!active())return;save('officialGrades',scores);save('gradesAt',new Date().toISOString());academicActive=true;toast('已同步 '+scores.length+' 条教务成绩');return;
    }
    const failures=await readSchoolHistory(active,false,syncStatus,finish);
    if(active())toast(failures?.length?'部分学期同步失败，可在学期起点页查看':'已同步教务课表');
  }catch(e){if(active())syncError=e.message||'教务同步失败，可重试';}
  finally{if(active()){syncing=false;syncMessage='';finish();}}
}
function anchorPage(){
  heading(main,'学期起点','教学校历');
  main.append(el('p','half-note','用校历第一周的周一换算排课日期。系统优先使用教务网提供的日期；可按校历修正。'));
  main.append(button('查看交大历年校历',()=>openWeb('https://jwc.sjtu.edu.cn/jxxl/lnxl.htm','历年校历'),'text-btn'));
  const zone=el('div');main.append(zone);
  const paint=()=>updateSection(zone,host=>{
    const terms=stored('terms',{}),anchors=stored('anchors',{});
    const keys=Object.keys(terms).filter(k=>terms[k].lessons.length);
    if(!keys.length)empty(host,'点击「刷新」，查看有排课的学期。');
    const box=el('div','box');host.append(box);
    keys.sort(M.compareNames).reverse().forEach(k=>{
      const row=el('label','row-field'),input=el('input');row.append(el('span','',M.termName(k)));
      input.type='date';input.value=anchors[k]||terms[k].start||M.starts[k]||'';
      input.addEventListener('change',()=>{if(!input.value)return;if(M.weekday(input.value)!==0){toast('请选择第一周周一');input.value=anchors[k]||terms[k].start||M.starts[k]||'';return;}anchors[k]=input.value;save('anchors',anchors);toast('已更新学期起点');});
      row.append(input);box.append(row);
    });
    stored('syncErrors',[]).forEach(e=>host.append(el('p','half-note',e)));
  });
  academicViews.push(paint);paint();
  schoolReader(async(active,live)=>{
    const before=zone.viewSignature;
    if(live)await readSchoolHistory(active,true,()=>{},paint);
    else{
      const data=await call('academicSnapshot');
      if(!data||!active())return false;
      save('terms',{...stored('terms',{}),...data.terms});save('syncErrors',[]);
      save('scheduleAt',new Date().toISOString());scheduleRevision++;academicActive=true;
    }
    if(!active())return false;
    paint();return before!==zone.viewSignature;
  });
}
function semesterTable(host,courses){
  const box=el('div','box workspace-grades'),table=el('table');
  const header=el('tr'),head=el('thead'),body=el('tbody');
  for(const label of ['课程','学分','成绩','绩点']){
    const cell=el('th','',label);cell.scope='col';header.append(cell);
  }
  head.append(header);
  for(const course of courses){
    const row=el('tr'),title=el('th','',course.name);title.scope='row';
    row.append(title,el('td','',course.credits??'-'),scoreElement('td',course.grade??'未评分',100),el('td','',course.points??'-'));
    body.append(row);
  }
  table.append(head,body);box.append(table);host.append(box);
}
function grades(){
  heading(main,'教务成绩','全部学期');
  const zone=el('div');main.append(zone);
  let reading=0,notice='';
  const paint=()=>updateSection(zone,host=>{
    if(state.browserDirect&&state.academicStatus!=='ready')return;
    const roster=stored('gradeCourses',null)??Object.entries(stored('terms',{})).flatMap(([key,term])=>{
      const [xnm,xqm]=key.split('-');return (term.lessons||[]).map(row=>({...row,xnm,xqm}));
    });
    const terms=M.semesterGrades(stored('officialGrades',[]),roster),at=stored('gradesAt','');
    if(at){
      const note=el('p','half-note','上次同步 · '+exact(at));note.dataset.syncTime='';host.append(note);
    }
    if(notice)host.append(el('p','half-note',notice));
    if(!terms.length)empty(host,at?'暂无教务课程或成绩记录。':'点击「刷新」，读取各学期的选课和成绩。');
    for(const term of terms){
      section(host,term.label,term.courses.length);
      const summary=el('div','semester-summary');
      summary.append(el('strong','','修读总学分 '+(term.credits??'-')),el('strong','','GPA '+term.gpa));
      if(term.unknown)summary.append(el('small','',term.unknown+' 门学分待公布'));
      host.append(summary);semesterTable(host,term.courses);
    }
  });
  async function read(active,live){
    const attempt=++reading;
    const results=await Promise.allSettled(['scores','academicCourses'].map(op=>call(op,{live})));
    if(!active()||attempt!==reading)return false;
    notice='';let failure;
    for(const [i,result] of results.entries()){
      if(result.status==='fulfilled'&&Array.isArray(result.value)){
        save(i?'gradeCourses':'officialGrades',result.value);
        if(!i){gradeRevision++;save('gradesAt',new Date().toISOString());}
        academicActive=true;
      }else{
        const error=result.reason||Error('教务列表格式异常');
        // Keep the other source and any previously downloaded rows during partial failures.
        if(!failure||schoolLoginRequired(error))failure=error;
        notice+=(i?'选课名单':'成绩')+'暂未更新。';
      }
    }
    const changed=paint();
    if(failure)throw failure;
    return changed;
  }
  academicViews.push(paint);paint();schoolReader(read,'grades');
  const ticket=version,user=state.user,active=()=>ticket===version&&state.user===user;
  if(state.connected||state.academicStatus==='ready'){
    read(active,false).catch(()=>{});
  }
}
function courseScores(r){
  loading(main,async store=>{
    const enrolls=await api('courses/'+r.c+'/enrollments?user_id=self&type[]=StudentEnrollment',true,store);
    const grades=enrolls.find(e=>e.grades)?.grades||{};
    const {courses:list}=await allCourses(store);
    const e=list.find(c=>c.id===Number(r.c))?.enrollments?.find(x=>/student/i.test(x.type||''))||{};
    return host=>{
      const box=el('div','box');host.append(box);
      gradeRow(box,'当前评分','Canvas 课程评分',grades.current_score??grades.current_grade??e.computed_current_score??e.computed_current_grade??'未公布',100);
      gradeRow(box,'课程总评','Canvas 课程评分',grades.final_score??grades.final_grade??e.computed_final_score??e.computed_final_grade??'未公布',100);
    };
  });
  gradeDetail(r);
}
function scoreElement(tag,value,total){
  const node=el(tag,'score',String(value));
  const tone=M.scoreTone(value,total);
  if(tone)node.classList.add(tone);
  return node;
}
function gradeRow(box,title,sub,score,total,fn){
  const b=fn?button('',fn,'grade'):el('div','grade'),body=el('div');
  body.append(el('h3','',title));if(sub)body.append(el('small','',sub));b.append(body,scoreElement('span',score,total));box.append(b);return b;
}
function gradeDetail(r){
  section(main,'各项作业评分');
  loading(main,async store=>{const rows=await assignmentIndex(r.c,store);return host=>{
    if(!rows.length)empty(host,'这门课程没有公布作业评分。');const box=el('div','box');host.append(box);
    [...rows].sort(M.byName).forEach(a=>gradeRow(box,a.name,'',M.assignmentScore(a),undefined,()=>go('assignment',{c:r.c,a:a.id})).dataset.assignment=a.id);
  };});
}
function settings(){
  heading(main,'设置','Canvas Helper');
  const box=el('div','box');main.append(box);
  const theme=el('label','row-field'),select=el('select');theme.append(el('strong','','外观'));
  for(const [key,name] of [['system','跟随系统'],['light','浅色'],['dark','深色']]){const o=el('option','',name);o.value=key;select.append(o);}
  select.value=state.theme;select.addEventListener('change',async()=>{try{apply(await call('theme',{value:select.value}));}catch(e){toast(e.message);}});
  theme.append(select);box.append(theme);
  const line=el('div','row-field'),txt=el('div');txt.append(el('h3','','截止提醒'),el('small','','进入截止前 24 小时、1 小时时提醒'));
  const sw=button('',async()=>{
    apply(await call('remind',{on:!state.remind}));render();if(!state.notifications)toast('请在系统设置中允许 Canvas Helper 发送通知');
  },'switch');sw.setAttribute('role','switch');sw.setAttribute('aria-label','截止提醒');sw.setAttribute('aria-checked',String(state.remind));sw.append(el('span'));line.append(txt,sw);if(state.connected)box.append(line);
  if(state.connected&&state.platform==='android'&&state.remind&&state.exactReminders===false){
    const exact=el('div','row-field');
    exact.append(el('small','','允许系统在锁屏时按提醒时间触发通知'),
      button('允许准时提醒',()=>call('reminderAlarmSettings'),'text-btn'));
    box.append(exact);
  }
  window.DesktopWindow?.settings(box);
  if(!state.browserDirect){section(main,'课程 AI 助教');window.CourseAssistant?.settings(main,call);}
  if(state.user){section(main,'账号');main.append(button('退出并清除本机数据',forgetAccount));}
}
window.incoming=(path,msg)=>{incomingRoute=path;if(msg)toast(msg);handleIncoming();};
function handleIncoming(){
  if(!state.connected||!incomingRoute)return;
  const p=incomingRoute;incomingRoute='';
  if(p==='share'){go('share');return;}
  const m=/^assignment\/(\d+)\/(\d+)$/.exec(p);if(m)go('assignment',{c:Number(m[1]),a:Number(m[2])});
}
setInterval(()=>document.querySelectorAll('[data-due]').forEach(paintDeadline),15000);
async function startApp(){
  try{
    const saved=await call('state');
    apply({...saved,connected:false});
    if(saved.browserDirect){
      render();
      if(!signedOut())checkBrowserSchools(['canvas','academic'],true);
    }else if(saved.hostedSSOUnavailable||saved.signedOut||signedOut())render();
    else unifiedLogin(false,true);
  }catch(e){
    state.connected=false;state.supportsSSO=true;loginError='未能读取本机登录状态，请重新打开学校登录。';render();
  }
  await call('ready');
}
window.openCourseAssistant=()=>{if(standaloneChat)assistant?.open();};
async function startReaderChat(){
  document.body.classList.add('chat-only');
  try{
    const page=await call('aiPage');
    document.documentElement.classList.toggle('dark',!!page.dark);
    assistant.setPage({...page,readContext:model=>call('aiContext',{model})});
    assistant.open();
  }catch(e){
    document.body.classList.remove('chat-only');main.textContent=e.message||'未能打开课程助教';
  }
}
if(standaloneChat)startReaderChat();else startApp();
