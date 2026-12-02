/* Isolated script on the user's official Canvas tab. Session cookies stay in this tab. */
(() => {
  'use strict';
  const SITE='https://oc.sjtu.edu.cn', API=SITE+'/api/v1/';
  if(location.origin!==SITE||window!==window.top)return;
  const id = input=>{
    const s=String(input);if(!/^[1-9]\d{0,18}$/.test(s))throw Error('资源编号无效');return s;
  };
  const operations=/^(?:courses(?:\/\d+\/(?:assignments(?:\/\d+)?|assignment_groups|tabs|files|folders|enrollments))?|folders\/\d+\/files|users\/self\/(?:todo|enrollments)|calendar_events|files\/\d+)$/;
  async function request(address, body, confirmation=false) {
    const u=new URL(address,API);
    if(u.origin!==SITE || u.username || u.password || (!u.pathname.startsWith('/api/v1/') && !(confirmation && /^\/files\/(?:\d+\/)?create_success$/.test(u.pathname))))throw Error('Canvas 接口地址无效');
    const headers={Accept:'application/json','X-Requested-With':'XMLHttpRequest'};
    if(body!==undefined){
      const tag=document.querySelector('meta[name=csrf-token]')?.content;
      // Canvas exposes this per-request CSRF nonce to its own UI. Never read a session cookie.
      const nonce=tag||(await window.cookieStore?.get('_csrf_token'))?.value;
      if(!nonce)throw Error('Canvas 未提供提交校验，请刷新官方课程页面后重试');
      headers['X-CSRF-Token']=decodeURIComponent(nonce);headers['Content-Type']='application/json';
    }
    const r=await fetch(u,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',cache:'no-store'});
    if(!r.ok)throw Error(r.status===401||r.type==='opaqueredirect'?'Canvas 需要重新登录':'Canvas 未完成请求（HTTP '+r.status+'）');
    const raw=await r.text();let data;
    try{data=JSON.parse(raw.replace(/^\s*while\s*\(\s*1\s*\)\s*;\s*/,''));}catch(_){throw Error('Canvas 需要重新登录');}
    return {data,link:r.headers.get('Link')||''};
  }
  async function identity() {
    const p=(await request('users/self/profile')).data;
    const login=String(p.login_id||'');
    let fingerprint='';
    if(/^\d{4,32}$/.test(login)){
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(login));
      fingerprint=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
    }
    return {user:id(p.id),fingerprint};
  }
  async function api(arg) {
    const raw=String(arg.path||'');
    if(raw.length>40000||/[\\#\r\n]/.test(raw)||!operations.test(decodeURIComponent(raw.split('?')[0])))throw Error('资源地址无效');
    let next=new URL(raw,API);
    if(!arg.list)return (await request(next)).data;
    next.searchParams.set('per_page','100');
    const rows=[],seen=new Set();
    while(!seen.has(next.href)&&seen.size<1000){
      seen.add(next.href);const {data,link}=await request(next);if(!Array.isArray(data))throw Error('学校未返回列表');
      rows.push(...data);const match=link.match(/<([^>]+)>\s*;\s*rel="next"/);if(!match)return rows;next=new URL(match[1],next);
    }
    throw Error('Canvas 分页异常');
  }
  async function perform(op,args,owner) {
    const who=await identity();
    if(who.user!==String(owner))throw Error('官方页面已切换账号，请重新连接');
    if(op==='identity')return who;
    let out;
    if(op==='api')out=await api(args);
    else if(op==='coursePage') {
      const slug=String(args.slug||'');if(!slug||slug.length>500||/[\\/?#]/.test(slug)||['.','..'].includes(slug))throw Error('课程页地址无效');
      const p=(await request('courses/'+id(args.course)+'/pages/'+encodeURIComponent(slug))).data;out={name:p.title,html:p.body};
    }else if(op==='file'){
      const meta=(await request('files/'+id(args.id))).data;if(meta.hidden_for_user||meta.locked_for_user)throw Error('此文件当前已锁定');
      out={id:meta.id,name:meta.display_name||meta.filename,mime:meta['content-type'],size:meta.size,url:meta.url};
    }else if(op==='launch'){
      out=(await request('courses/'+id(args.course)+'/external_tools/sessionless_launch?id='+id(args.tool)+'&launch_type=course_navigation')).data.url;
    }else if(op==='ticket'||op==='submit'){
      const prefix='courses/'+id(args.course)+'/assignments/'+id(args.assignment);
      const task=(await request(prefix+'?include[]=submission')).data;
      if(task.locked_for_user||!task.submission_types?.includes('online_upload'))throw Error('该作业不接受文件提交');
      if(op==='ticket'){
        const {name,size,content_type}=args.file||{};
        if(typeof name!=='string'||!name||name.length>512||!Number.isSafeInteger(size)||size<0||size>250*1024*1024)throw Error('附件无效');
        if(task.allowed_extensions?.length&&!task.allowed_extensions.some(e=>'.'+String(e).toLowerCase()===name.toLowerCase().match(/\.[^.]+$/)?.[0]))throw Error('该作业不接受所选格式');
        out=(await request(prefix+'/submissions/self/files',{name,size,content_type})).data;
      }else{
        if(!Array.isArray(args.ids)||!args.ids.length||args.ids.length>32)throw Error('请选择要提交的附件');
        out=(await request(prefix+'/submissions',{submission:{submission_type:'online_upload',file_ids:args.ids.map(x=>Number(id(x)))}})).data;
      }
    }else if(op==='confirm'){
      const u=new URL(args.path,SITE);
      if(u.origin!==SITE||!/^\/(?:api\/v1\/)?files\/(?:\d+\/)?(?:\d+|create_success|createSuccess)$/.test(u.pathname))throw Error('无效的上传确认地址');
      out=id((await request(u,undefined,true)).data.id);
    }else throw Error('不支持的 Canvas 操作');
    if((await identity()).user!==who.user)throw Error('官方页面账号已更改');
    return out;
  }
  async function message(op,args={}) {
    const result=await chrome.runtime.sendMessage({side:'canvas',op,...args});
    if(result?.error)throw Error(result.error);
    return result?.value;
  }
  let promptHost,generation=0;
  async function prompt() {
    const run=++generation;
    promptHost?.remove();
    const grant=await message('pending');if(!grant||run!==generation)return;
    let who;try{who=await identity();}catch(_){return;}
    if(run!==generation)return;
    const allow=()=>message('grant',{flow:grant.flow,who});
    if(grant.savedUser===who.user){await allow();return;}
    if(!grant.interactive){await message('cancel',{flow:grant.flow});return;}
    const host=document.createElement('div');promptHost=host;
    host.style.cssText='all:initial;position:fixed;bottom:18px;right:18px;z-index:2147483647;max-width:calc(100vw - 36px)';
    const shadow=host.attachShadow({mode:'closed'}),box=document.createElement('section');
    box.style.cssText='box-sizing:border-box;width:340px;max-width:100%;padding:18px;background:#fff;color:#202020;border:1px solid #ccc;border-radius:12px;box-shadow:0 4px 18px #0003;font:15px/1.55 system-ui,sans-serif';
    const title=document.createElement('strong');title.textContent='关联本机 Canvas Helper';
    const note=document.createElement('p');note.textContent='允许本机 Canvas Helper 读取此 Canvas 账号的课程、文件和录播，在你确认后提交作业，并同步同一学生的教务课表和成绩？下次可自动恢复；可在应用中退出解除关联。';
    function button(label,action,primary=false){
      const b=document.createElement('button');b.textContent=label;b.style.cssText='font:inherit;padding:6px 10px;border-radius:5px;margin-right:8px;border:1px solid #bbb;background:'+(primary?'#c8161e;color:white':'white;color:#202020');
      b.onclick=async e=>{if(!e.isTrusted)return;b.disabled=true;try{await action();host.remove();}catch(err){note.textContent=err.message;b.disabled=false;}};return b;
    }
    box.append(title,note,button('同意关联',async()=>{if((await identity()).user!==who.user)throw Error('账号已切换，请重新连接');await allow();},true),button('取消',()=>message('cancel',{flow:grant.flow})));
    shadow.append(box);document.documentElement.append(host);
  }
  chrome.runtime.onMessage.addListener((m,s,r)=>{
    if(s.id!==chrome.runtime.id)return;
    if(m.op==='canvasPrompt'){prompt().catch(()=>{});r(true);return;}
    if(m.op==='canvasRead'){perform(m.kind,m.args||{},m.owner).then(value=>r({value}),e=>r({error:e.message}));return true;}
  });
  prompt().catch(()=>{});
})();
