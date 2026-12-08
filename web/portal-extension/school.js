(() => {
  'use strict';
  if (location.origin !== 'https://i.sjtu.edu.cn' || window !== window.top) return;
  const SCORE = '/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005';
  const LESSON = '/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151';
  const EXAM = '/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105';
  const gradeFields = 'kcmc cj xf jd xnm xqm xnmmc xqmmc kch jxb_id'.split(' ');
  const lessonFields = 'kcmc kch xf jxb_id jxbmc xqj jcs jc zcd cdmc xm xqmc'.split(' ');
  class LoginRequired extends Error {}
  class DifferentStudent extends Error {}
  async function post(path, data, field) {
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 16000);
    try {
      const response = await fetch(path, {method:'POST', credentials:'same-origin', redirect:'manual', cache:'no-store',
        headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},
        body:new URLSearchParams(data), signal:abort.signal});
      if (response.type === 'opaqueredirect' || [401,403,901].includes(response.status) ||
          response.headers.get('sessionstatus')?.toLowerCase() === 'timeout') throw new LoginRequired();
      if (!response.ok) throw Error('教务网暂时无法查询（HTTP '+response.status+'）');
      let raw;
      try { raw = await response.json(); } catch (_) { throw new LoginRequired(); }
      if (!Array.isArray(raw?.[field])) throw new LoginRequired();
      return raw;
    } finally { clearTimeout(timer); }
  }
  function term() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {timeZone:'Asia/Shanghai',year:'numeric',month:'numeric'})
      .formatToParts(new Date()).map(({type,value}) => [type,Number(value)]));
    return {year:parts.month >= 9 ? parts.year : parts.year - 1, part:parts.month >= 9 || parts.month === 1 ? 3 : parts.month >= 7 ? 16 : 12};
  }
  function timetable({year,part}) {
    if (!Number.isInteger(year) || year < 1980 || year > 2100 || ![3,12,16].includes(part)) throw Error('学期参数无效');
    return post(LESSON,{xnm:year,xqm:part,kzlx:'ck'},'kbList');
  }
  function gradePage(page,size=100) {
    return post(SCORE,{xnm:'',xqm:'',_search:'false','queryModel.showCount':size,'queryModel.currentPage':page,
      'queryModel.sortName':'','queryModel.sortOrder':'asc'},'items');
  }
  function pick(row, keys) {
    const result={};
    for(const key of keys)if(['string','number'].includes(typeof row?.[key]))result[key]=String(row[key]).slice(0,1000);
    return result;
  }
  function student(info) {
    // Official teaching responses identify students by 学号. Names alone are ambiguous.
    const id = info?.xh || info?.XH || info?.xh_id || info?.XH_ID;
    return id && /^[a-z0-9_-]{4,32}$/i.test(String(id)) ? String(id) : '';
  }
  async function identity(termData) {
    const data = termData || await timetable(term());
    const id = student(data.xsxx) || student(data) || student((await gradePage(1,1)).items[0]);
    if (!id) throw Error('教务网未返回可核对的学号，请检查登录或使用教务文件导入');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
    const fingerprint = [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
    return {id,fingerprint};
  }
  function lessons(data) {
    return {lessons:data.kbList.map(x=>pick(x,lessonFields)),start:String(data.xqksrq||data.xsxx?.xqksrq||'').slice(0,10)};
  }
  async function grades(id,roster=false) {
    const rows = [];
    for (let page=1; page<=200; page++) {
      const data=roster?await post('/xkcx/xkmdcx_cxXkmdcxIndex.html?doType=query&gnmkdm=N255010',
        {xnm:'',xqm:'',xh:id,'queryModel.currentPage':page,'queryModel.showCount':100},'items'):await gradePage(page);
      if (data.items.some(x=>(roster||student(x)) && student(x)!==id)) throw new DifferentStudent();
      rows.push(...data.items.map(x=>pick(x,roster?['kcmc','kch','jxb_id','xf','xqm','xnm']:gradeFields)));
      if (data.totalPage != null && Number.isFinite(Number(data.totalPage)) ?
          page >= Number(data.totalPage) : data.items.length<100) return rows;
    }
    throw Error('教务成绩分页异常');
  }
  async function exams({year,part},id) {
    const fields='kcmc kch kssj ksrq ksmc cdxqmc xqmc cdmc zwh ksfs ksbz bz1'.split(' '),rows=[];
    for(let page=1;page<=20;page++){
      const data=await post(EXAM,{xnm:year,xqm:part,ksmcdmb_id:'',kch:'',kc:'',ksrq:'',kkbm_id:'',
        _search:'false','queryModel.showCount':100,'queryModel.currentPage':page,'queryModel.sortOrder':'asc'},'items');
      if(data.items.some(row=>student(row)&&student(row)!==id))throw new DifferentStudent();
      rows.push(...data.items.map(row=>pick(row,fields)));
      if(data.totalPage!=null?page>=Number(data.totalPage):data.items.length<100)return rows;
    }
    throw Error('教务考试安排分页异常');
  }
  async function read(kind,args,fingerprint) {
    if (!['academicSession','resumeAcademic','scores','lessons','exams','academicCourses'].includes(kind)) throw Error('未知教务操作');
    const current=term(), timetableData=await timetable(['lessons','exams'].includes(kind) ? args : current);
    const who=await identity(timetableData);
    if (who.fingerprint !== fingerprint) throw new DifferentStudent();
    if (kind==='academicSession') return true;
    if (kind==='lessons') return lessons(timetableData);
    if(kind==='exams'){
      const rows=await exams(args,who.id);
      if((await identity()).fingerprint!==fingerprint)throw new DifferentStudent();
      return rows;
    }
    let rows;
    if (kind==='scores'||kind==='academicCourses') rows=await grades(who.id,kind==='academicCourses');
    else {
      try {rows=await grades(who.id);} catch (err) {if (err instanceof LoginRequired || err instanceof DifferentStudent) throw err;}
    }
    if ((await identity()).fingerprint !== fingerprint) throw new DifferentStudent();
    if (kind==='scores'||kind==='academicCourses') return rows;
    return {...current,term:lessons(timetableData),...(rows ? {grades:rows} : {})};
  }
  const call=async data=>{
    const answer=await chrome.runtime.sendMessage({side:'school',...data});
    if (answer?.error) throw Error(answer.error);
    return answer?.value;
  };
  let generation=0, host;
  async function prompt() {
    const run=++generation;
    host?.remove();
    const link=await call({op:'pending'});
    if (!link || generation!==run) return;
    // The school page never sees app credentials or session tokens. Consent lives in an
    // isolated content script with a closed shadow root and requires a real user click.
    host=document.createElement('div');
    host.style.cssText='all:initial;position:fixed;bottom:14px;right:14px;z-index:2147483647;max-width:calc(100vw - 28px)';
    const shadow=host.attachShadow({mode:'closed'});
    const box=document.createElement('section');
    box.setAttribute('aria-label','Canvas Helper 教务关联');
    box.style.cssText='display:block;box-sizing:border-box;width:330px;max-width:100%;padding:16px;color:#202020;background:#fff;border:1px solid #ccc;border-radius:12px;box-shadow:0 4px 18px #0003;font:14px/1.6 system-ui,sans-serif';
    const heading=document.createElement('strong');heading.textContent='Canvas Helper · 关联教务';
    const note=document.createElement('p');note.setAttribute('role','status');note.textContent='正在核对当前教务账号…';
    const controls=document.createElement('div');
    function button(label,fn) {
      const b=document.createElement('button');b.textContent=label;
      b.style.cssText='border:1px solid #bbb;background:white;color:#202020;border-radius:6px;padding:6px 10px;margin-right:8px;cursor:pointer;font:inherit';
      b.onclick=e=>{if(e.isTrusted)fn().catch(()=>{note.textContent='操作失败，请重试。';});};
      return b;
    }
    const cancel=button('取消',async()=>{await call({op:'cancel',flow:link.flow});host.remove();});
    controls.append(cancel);box.append(heading,note,controls);shadow.append(box);document.documentElement.append(host);
    async function verify(){
      controls.replaceChildren(cancel);
      try {
        const who=await identity();
        if(run!==generation)return;
        if(link.expected) {
          if(who.fingerprint!==link.expected) {
            note.textContent='教务登录与 Canvas 学号不一致。请切换到同一学校账号，再检查登录。';
            controls.replaceChildren(button('检查登录',verify),cancel);await call({op:'attention'});return;
          }
          if(await call({op:'grant',flow:link.flow,fingerprint:who.fingerprint})){host.remove();return;}
        }
        if(link.sso)await call({op:'attention'});
        note.textContent='允许本机 Canvas Helper 的「'+(link.owner || '访客')+'」读取学号尾号 '+who.id.slice(-4)+' 的课表和成绩？';
        const allow=button('同意关联',async()=>{
          allow.disabled=true;
          try {
            const confirmed=await identity();
            if(confirmed.fingerprint!==who.fingerprint){await verify();return;}
            if(!await call({op:'grant',flow:link.flow,fingerprint:confirmed.fingerprint})) throw Error('关联请求已失效');
            host.remove();
          } catch (err) { note.textContent=err.message || '关联失败'; allow.disabled=false; }
        });
        allow.style.background='#c8161e';allow.style.color='#fff';
        controls.replaceChildren(allow,cancel);
      } catch(err) {
        if(run!==generation)return;
        note.textContent=err instanceof LoginRequired?'请在学校页面完成登录，再点击「检查登录」。':err.message||'学校暂时无法查询';
        controls.replaceChildren(button('检查登录',verify),cancel);
      }
    }
    await verify();
  }
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if (sender.id!==chrome.runtime.id) return;
    if (m.op==='prompt') { prompt().catch(()=>{});reply(true);return; }
    if (m.op!=='read') return;
    read(m.kind,m.args,m.fingerprint).then(value=>reply({value}),err=>{
      if(err instanceof LoginRequired || err instanceof DifferentStudent) reply({changed:true});
      else reply({error:err.message || '教务查询失败'});
    });
    return true;
  });
  prompt().catch(()=>{});
})();
