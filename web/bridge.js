'use strict';
(() => {
  const local = localStorage;
  const direct = window.DirectSchool;
  let browserOwner='', submitting=false, oauthAvailable=false, localWindowSSO=false, authMode='';
  const isDesktop=!!document.querySelector('meta[name=canvas-desktop]');
  let account = '', connected = false, reminding = false, scanTimer, scanning=false;
  const pref = (user, k) => 'canvas-web:'+user+':'+k;
  const themeMedia = matchMedia('(prefers-color-scheme: dark)');
  let theme = local.getItem('canvas-web:theme') || 'system';
  const dark = () => theme==='dark'||(theme==='system'&&themeMedia.matches);
  themeMedia.addEventListener('change',()=>window.systemTheme?.(dark()));
  const headers={'X-Canvas-Helper':'1'};
  async function response(r) {
    let v;
    try {v=await r.json();} catch (_) {throw Error('服务未返回有效响应，请刷新后重试');}
    if (!r.ok) throw Error(typeof v.error==='string'?v.error:'请求失败');
    return v;
  }
  async function rpc(op,args={}) {
    const limit={state:4500,resumeSSO:18000,focusLocalSSO:4000,cancelLocalSSO:4000,loginSSO:310000}[op];
    const controller=limit ? new AbortController() : undefined;
    const timer=controller && setTimeout(()=>controller.abort(),limit);
    try{
      const result=await fetch('/api/device/'+op,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(args),credentials:'same-origin',cache:'no-store',signal:controller?.signal});
      if(op!=='aiChat'||!result.ok||!result.headers?.get('Content-Type')?.includes('ndjson'))return await response(result);
      const reader=result.body.getReader(),decoder=new TextDecoder();let buffer='';
      try{
        while(true){
          const {value,done}=await reader.read();
          buffer+=decoder.decode(value,{stream:!done});
          let end;
          while((end=buffer.indexOf('\n'))>=0){
            const packet=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
            if(packet.error)throw Error(packet.error);
            if(typeof packet.text==='string')return packet;
            if(packet.delta)window.courseChatDelta?.(args.requestId,packet.delta);
          }
          if(done)throw Error('回答传输中断，请重试。');
        }
      }finally{reader.releaseLock();}
    }catch(error){
      if(controller?.signal.aborted)throw Error('学校登录暂时没有响应，可以重试。');
      throw error;
    }finally{
      if(controller)clearTimeout(timer);
    }
  }
  function state(s) {
    if ('oauthAvailable' in s) oauthAvailable=!!s.oauthAvailable;
    if ('localWindowSSO' in s) localWindowSSO=!!s.localWindowSSO;
    if(browserOwner)s={...s,user:browserOwner,connected:true,authMode:'browser'};
    authMode=s.authMode ?? (s.connected && account===s.user ? authMode : '');
    account=s.user||'';connected=!!s.connected;
    reminding=local.getItem(pref(account,'remind'))==='1'&&'Notification' in window&&Notification.permission==='granted';
    return {...s,supportsSSO:true,platform:isDesktop?'desktop':'web',theme,dark:dark(),notifications:'Notification' in window&&Notification.permission==='granted',remind:reminding};
  }
  let notificationWorker;
  async function notify(title, options, route) {
    if ('serviceWorker' in navigator) {
      try {
        notificationWorker ||= navigator.serviceWorker.register('/web/notify-worker.js');
        const registration = await notificationWorker;
        const worker=registration.installing||registration.waiting;
        if (!registration.active && worker) await new Promise(resolve=>{
          const done=()=>{clearTimeout(timeout);worker.removeEventListener('statechange',changed);resolve();};
          const changed=()=>{if(worker.state==='activated'||worker.state==='redundant')done();};
          const timeout=setTimeout(done,5000);worker.addEventListener('statechange',changed);changed();
        });
        if (registration.active) {
          await registration.showNotification(title, {...options, data:{route}});
          return;
        }
      } catch (_) { notificationWorker=null; }
    }
    const n = new Notification(title, options);
    n.onclick=()=>{window.focus();window.incoming?.(route,'');n.close();};
  }
  navigator.serviceWorker?.addEventListener('message', e=>{
    if(e.origin===location.origin && /^assignment\/\d+\/\d+$/.test(e.data?.route||''))window.incoming?.(e.data.route,'');
  });
  async function scan() {
    if (scanning||!reminding||!connected)return;
    const user=account;scanning=true;
    try {
      const courses=await operation('api',{path:'courses?enrollment_state=active',list:true});
      let sent=JSON.parse(local.getItem(pref(user,'notified'))||'{}');
      for(const [k,date] of Object.entries(sent))if(date<Date.now())delete sent[k];
      for(const c of courses) {
        if(!reminding||user!==account)return;
        let assignments;try{assignments=await operation('api',{path:Model.assignmentListPath(c.id),list:true});}catch(_){continue;}
        for(const a of assignments.flatMap(group=>group.assignments||[])) {
          if(!reminding||user!==account)return;
          const due=Date.parse(Model.deadline(a)), left=due-Date.now(), sub=a.submission||{};
          if(!Number.isFinite(left)||left<=0||left>86400000||a.published===false||sub.excused||sub.submitted_at||sub.workflow_state==='graded')continue;
          const stage=left<=3600000?1:24,key=[c.id,a.id,due,stage].join('-');
          if(sent[key])continue;
          await notify(a.name,{tag:'canvas-'+user+'-'+key,body:c.name+' · '+Model.hoursMinutes(left)+'后截止'},'assignment/'+c.id+'/'+a.id);
          sent[key]=due;local.setItem(pref(user,'notified'),JSON.stringify(sent));
        }
      }
    } catch (_) { /* Retry while the application is open. */ }
    finally {scanning=false;}
  }
  function periodic() {
    clearTimeout(scanTimer);
    if(reminding&&connected)scanTimer=setTimeout(async()=>{await scan();periodic();},15*60*1000);
  }
  function startScan() {
    clearTimeout(scanTimer);if(reminding&&connected)scanTimer=setTimeout(async()=>{await scan();periodic();},500);
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)startScan();});
  const el=(name,text)=>{const n=document.createElement(name);if(text)n.textContent=text;return n;};
  async function chooseFiles() {
    return new Promise(resolve=>{
      const input=el('input');input.type='file';input.multiple=true;input.hidden=true;document.body.append(input);
      const finish=files=>{input.remove();resolve(files);};
      input.oncancel=()=>finish([]);input.onchange=()=>finish([...input.files]);input.click();
    });
  }
  async function upload(f) {
    const id=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    await response(await fetch('/api/uploads/'+id+'?name='+encodeURIComponent(f.name),{method:'POST',headers:{...headers,'Content-Type':f.type||'application/octet-stream'},body:f}));
  }
  function snapshot() {
    try {return JSON.parse(local.getItem(pref(account,'academic')));}catch(_){return null;}
  }
  function normalizeAcademic(raw) {
    if(raw?.format!=='sjtu-canvas-helper-academic-1'||!Array.isArray(raw.grades)||!raw.terms||typeof raw.terms!=='object') throw Error('请选择交大教务导出的 JSON 文件');
    const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>typeof value?.[k]==='string'||typeof value?.[k]==='number').map(k=>[k,String(value[k]).slice(0,600)]));
    const terms=Object.create(null);
    for(const [key,entry] of Object.entries(raw.terms)){
      if(!/^\d{4}-(?:3|12|16)$/.test(key)||!Array.isArray(entry?.lessons))throw Error('课表格式错误');
      terms[key]={start:/^\d{4}-\d{2}-\d{2}$/.test(entry.start)?entry.start:'',lessons:entry.lessons.map(row=>pick(row,['kcmc','kch','xf','jxb_id','jxbmc','xqj','jcs','jc','zcd','cdmc','xm','xqmc']))};
      if(Array.isArray(entry.exams))terms[key].exams=entry.exams.map(row=>pick(row,Model.examFields));
    }
    if(!Object.keys(terms).length)throw Error('导出文件缺少课表');
    return {terms,courses:Array.isArray(raw.courses)?raw.courses.map(row=>pick(row,['kcmc','xf','xnm','xqm','kch','jxb_id'])):undefined,grades:raw.grades.map(row=>pick(row,['kcmc','cj','xf','jd','xnm','xqm','xnmmc','xqmmc','kch','jxb_id']))};
  }
  async function academicLogin() {
    const exporter=await fetch('/web/school-export.js').then(r=>{if(!r.ok)throw Error('未能读取教务导出工具');return r.text();});
    // A standalone bookmark runs entirely on the school's authenticated origin.
    const bookmark='javascript:'+encodeURIComponent('void '+exporter.slice(exporter.indexOf('(async function')));
    const owner=account;
    return new Promise(resolve=>{
      const d=el('dialog');d.className='academic-import';const finish=v=>{d.close();d.remove();resolve(v);};
      const title=el('h2','同步交大教务'), steps=el('ol');
      const install=el('li','将这个书签拖到浏览器书签栏：'),link=el('a','导出交大教务');link.href=bookmark;link.draggable=true;
      link.addEventListener('click',e=>{e.preventDefault();msg.textContent='请将此链接拖到书签栏，或点「复制书签地址」后手动新建书签。';});install.append(link);
      const copy=el('button','复制书签地址');copy.className='text-btn';
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(bookmark);msg.textContent='已复制。新建书签，将复制的内容粘贴到网址栏。';}catch(_){msg.textContent='请右键导出书签，复制链接地址。';}};install.append(' ',copy);
      const sign=el('li'),school=el('a','打开教学信息服务网');school.href='https://i.sjtu.edu.cn/jaccountlogin';school.target='_blank';school.rel='noopener noreferrer';sign.append(school,'，登录后在学校页面点刚才的书签，保存教务数据文件。');
      steps.append(install,sign,el('li','回到这里，选择刚下载的 JSON 文件。'));
      const input=el('input');input.type='file';input.accept='.json,application/json';input.setAttribute('aria-label','选择教务导出文件');
      const msg=el('p');msg.setAttribute('role','status');const cancel=el('button','关闭');cancel.className='btn';cancel.onclick=()=>finish(false);
      input.onchange=async()=>{try{const f=input.files[0];if(!f)return;if(f.size>8*1024*1024)throw Error('导出文件过大');const data=normalizeAcademic(JSON.parse(await f.text()));if(owner!==account)throw Error('账号已更改，请重新导入');local.setItem(pref(owner,'academic'),JSON.stringify(data));finish(true);}catch(e){msg.textContent=e.message;input.value='';}};
      d.oncancel=e=>{e.preventDefault();finish(false);};
      d.append(title,steps,input,msg,cancel);document.body.append(d);d.showModal();
    });
  }
  function helperSSO(op,args={},owner=browserOwner){return rpc('webSSO'+op,{...args,user:owner});}

  async function serverSSO(interactive) {
    const result=await rpc(interactive?'loginSSO':'resumeSSO');
    if (!result?.authUrl) return state(result);
    const u=new URL(result.authUrl);
    if(u.origin!=='https://oc.sjtu.edu.cn'||u.pathname!=='/login/oauth2/auth')throw Error('学校授权地址无效');
    location.assign(u.href);
    // The callback returns to this page. Leave the sign-in message visible during navigation.
    return new Promise(()=>{});
  }

  async function connectSSO(interactive){
    const connector=window.SchoolConnector;
    const canReuseBrowser = !isDesktop && !oauthAvailable && authMode!=='localWindow' &&
      (!interactive || !localWindowSSO) && connector?.localOrigin;
    if(canReuseBrowser && await connector.supportsSSO()){
      const user=await connector.connectCanvas(interactive);
      if(!user){
        browserOwner='';
        if(!interactive){
          const prior=await rpc('state');
          if(prior.hasSaved||prior.connected||localWindowSSO){
            const restored=state(await rpc('resumeSSO'));startScan();return restored;
          }
        }
        return state({...await rpc('state'),connected:false});
      }
      const bound=await helperSSO('Bind',{},user);browserOwner=user;
      const result=state(bound);startScan();return result;
    }
    const result=await serverSSO(interactive);
    if(result.connected && result.authMode==='localWindow'){
      try{local.setItem('canvas-helper:school-signed-in',crypto.randomUUID());}catch(_){}
    }
    startScan();return result;
  }
  async function schoolOperation(op,args){
    if(direct)return direct.perform(op,args);
    if(!browserOwner)return rpc(op,args);
    const owner=browserOwner,read=(kind,args)=>window.SchoolConnector.canvas(kind,args,owner);
    if(op==='api'||op==='coursePage')return read(op,args);
    if(op==='file')return helperSSO('File',await read('file',args),owner);
    if(op==='recordings'||op==='playRecording'){
      const url=await read('launch',{course:args.course,tool:args.tool});
      return helperSSO(op==='recordings'?'Recordings':'Tracks',{...args,url},owner);
    }
    if(op==='files')return helperSSO('Files',{},owner);
    if(op==='removeFile')return helperSSO('RemoveFile',args,owner);
    if(op==='submit'){
      if(submitting)throw Error('作业正在提交');submitting=true;
      let lease;
      try{
        const ready=await helperSSO('BeginSubmit',{},owner);lease=ready.lease;
        const ids=[];
        for(const file of ready.files){
          const ticket=await read('ticket',{...args,file});
          const uploaded=await helperSSO('Transfer',{key:file.key,ticket,lease},owner);
          ids.push(uploaded.id||await read('confirm',{path:uploaded.confirm}));
        }
        const receipt=await read('submit',{...args,ids});
        await helperSSO('EndSubmit',{lease,submitted:true},owner);lease=null;return receipt;
      }finally{
        if(lease)await helperSSO('EndSubmit',{lease,submitted:false},owner).catch(()=>{});
        submitting=false;
      }
    }
    return rpc(op,args);
  }
  async function desktopFiles(op,args) {
    const owner=String(args.user);
    if(!isDesktop || !connected || account!==owner || !/^[1-9]\d*$/.test(owner) || !/^[1-9]\d*$/.test(String(args.course)))throw Error('请重新打开当前账号的课程');
    const folder='/api/local-courses/'+owner+'/'+args.course;
    if(op==='localCourseFiles')return response(await fetch(folder,{cache:'no-store'}));
    if(op==='localCourseFile'){
      const source=folder+'/files/'+encodeURIComponent(args.name);
      await window.WebPreview.open(op,{name:args.name,size:args.size,mime:args.mime,localSource:source},args);
      return true;
    }
    const files=await chooseFiles(), failures=[];
    let added=0, existing=0;
    for(const file of files){
      if(!connected||account!==owner)throw Error('账号已更改，导入已停止');
      try{
        const result=await response(await fetch(folder+'/files/'+encodeURIComponent(file.name),{
          method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body:file}));
        if(result.added)added++;else existing++;
      }catch(error){failures.push(file.name+' · '+error.message);}
    }
    return {added,existing,failures};
  }
  async function operation(op,args) {
    if(['localCourseFiles','localCourseFile','localCourseImport'].includes(op))return desktopFiles(op,args);
    if(direct){
      if(op==='state')return state(direct.state());
      if(op==='checkSchools'){
        const value=state(await direct.check(args.sources));startScan();return value;
      }
      if(op==='logout'){
        for(const key of ['remind','notified'])local.removeItem(pref(account,key));
        direct.logout();state(direct.state());clearTimeout(scanTimer);return true;
      }
      if(!['theme','remind','ready','web','file'].includes(op))return direct.perform(op,args);
    }
    if(op==='resumeSSO'||op==='loginSSO')return connectSSO(op==='loginSSO');
    if(op==='state'){
      const value=state(await rpc(op,args));startScan();return value;
    }
    if(op==='theme'){theme=args.value;local.setItem('canvas-web:theme',theme);return state(direct?direct.state():await rpc(op,args));}
    if(op==='remind'){
      const allowed=args.on && 'Notification' in window && await Notification.requestPermission()==='granted';
      local.setItem(pref(account,'remind'),allowed?'1':'0');const result=state(direct?direct.state():await rpc(op,{on:allowed}));startScan();return result;
    }
    if(op==='logout'){
      const user=account;if(submitting)throw Error('作业正在提交');await rpc(op,args);browserOwner='';await window.SchoolConnector?.disconnect(user).catch(()=>{});for(const k of ['academic','remind','notified'])local.removeItem(pref(user,k));
      connected=false;reminding=false;account='';authMode='';clearTimeout(scanTimer);return true;
    }
    if(op==='academicImportOnly')return !isDesktop && authMode!=='localWindow' && !(await window.SchoolConnector?.available());
    if(op==='academicSnapshot')return snapshot();
    if(['academicLogin','academicSession','resumeAcademic','scores','lessons','exams','academicCourses'].includes(op)){
      if(isDesktop || authMode==='localWindow')return rpc(op,args);
      if(await window.SchoolConnector?.available()){
        if(op==='resumeAcademic'&&browserOwner)await window.SchoolConnector.academicAfterSSO(account);
        return window.SchoolConnector.invoke(op,args,account);
      }
    }
    if(op==='academicLogin')return academicLogin();
    if(op==='academicSession')return false; // A manual sync always offers a fresh export.
    if(op==='resumeAcademic'||op==='scores'||op==='lessons'||op==='exams'||op==='academicCourses'){
      if(args.live)throw Error('当前未连接教务网，请同步教务或导入新的教务文件');
      const data=snapshot();
      if(op==='resumeAcademic'){
        if(!data)return null;
        const now=new Date(),month=now.getMonth()+1, key=(month>=9?now.getFullYear():now.getFullYear()-1)+'-'+(month>=9||month===1?3:month>=7?16:12);
        const selected=data.terms[key]?key:Object.keys(data.terms).sort(Model.compareNames).at(-1),[year,part]=selected.split('-').map(Number);
        return {year,part,term:data.terms[selected],grades:data.grades};
      }
      if(!data)throw Error('请先导入教务数据');
      if(op==='scores')return data.grades;
      if(op==='academicCourses')return data.courses??Object.entries(data.terms).flatMap(([key,term])=>{
        const [xnm,xqm]=key.split('-');return term.lessons.map(lesson=>({...lesson,xnm,xqm}));
      });
      const result=data.terms[args.year+'-'+args.part];if(!result)throw Error('导出文件未包含该学期');
      if(op==='exams'){
        if(!Array.isArray(result.exams))throw Error('导出文件未包含该学期的考试安排');
        return result.exams;
      }
      return result;
    }
    if(op==='ready'){const launch=new URL(location.href);const route=launch.searchParams.get('assignment');if(/^assignment\/\d+\/\d+$/.test(route||'')){launch.searchParams.delete('assignment');history.replaceState(null,'',launch);window.incoming?.(route,'');}return true;}
    if(op==='pick'){for(const f of await chooseFiles())await upload(f);return schoolOperation('files',{});}
    if(op==='file'||op==='playRecording'){
      await window.WebPreview.open(op,schoolOperation(op,args),args);return true;
    }
    if(op==='web'){
      const address=new URL(args.url);if(address.protocol!=='https:')throw Error('只支持 HTTPS 页面');
      const page=address.origin==='https://oc.sjtu.edu.cn' && address.pathname.match(/^\/courses\/(\d+)\/pages\/([^/]+)\/?$/);
      if(page&&String(args.course)===page[1]){
        const item=await schoolOperation('coursePage',{course:args.course,slug:decodeURIComponent(page[2])});
        await window.WebPreview.open('coursePage',item,args);return true;
      }
      window.open(address.href,'_blank','noopener,noreferrer');return true;
    }
    return schoolOperation(op,args);
  }
  window.Device={async invoke(id,op,raw){
    try {window.reply(id,await operation(op,JSON.parse(raw)),null);}
    catch (error) {window.reply(id,null,error.message||'操作失败');}
  }};
})();
