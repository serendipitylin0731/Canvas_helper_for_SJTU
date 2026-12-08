// Loaded only by the hosted browser workspace. Every school request goes to its own origin.
'use strict';
(() => {
  const canvas = 'https://oc.sjtu.edu.cn', teaching = 'https://i.sjtu.edu.cn', calendar = 'https://calendar.sjtu.edu.cn';
  const apiBase = canvas + '/api/v1/';
  const labels = {canvas:'Canvas', academic:'教学信息服务网', calendar:'交我办日历'};
  const access = {canvas:'idle', academic:'idle'};
  let profile, student, epoch = 0;
  const reads = new Map();
  const validId = value => /^[1-9]\d{0,18}$/.test(String(value));
  const share = (key, fn) => {
    if (!reads.has(key)) {
      const task = fn().finally(() => { if (reads.get(key) === task) reads.delete(key); });
      reads.set(key, task);
    }
    return reads.get(key);
  };
  function failure(source, kind) {
    const reason = {login:'需要登录', unreadable:'响应无法读取，请检查网络或学校是否允许本站跨域访问',
      invalid:'未返回预期的数据', mismatch:'账号与当前 Canvas 账号无法核对'}[kind]||'连接尚未就绪';
    return Object.assign(Error(labels[source] + ' · ' + reason), {kind});
  }
  async function request(source, url, body, binary=false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), binary ? 90000 : 9000);
    try {
      const res = await fetch(url, {mode:'cors', credentials:'include', redirect:binary?'follow':'manual',
        referrerPolicy:'no-referrer', cache:'no-store', signal:controller.signal,
        method:body?'POST':'GET', headers:{Accept:binary?'*/*':'application/json'}, body});
      if (res.type === 'opaqueredirect') throw failure(source,'unreadable');
      if (res.status === 401 || (source==='academic' && (res.status===901 || res.headers.get('sessionstatus')==='timeout'))) throw failure(source,'login');
      if (!res.ok) throw Object.assign(Error(labels[source]+' · HTTP '+res.status),{kind:'unreadable'});
      if (binary) {
        if (Number(res.headers.get('Content-Length')) > 250*1024*1024) throw Error('文件超过 250 MB，请在学校原页下载。');
        return await res.blob();
      }
      const text = await res.text();
      try { return {data:JSON.parse(text.replace(/^\s*while\s*\(\s*1\s*\)\s*;\s*/,'')), link:res.headers.get('Link')}; }
      catch (_) { throw failure(source,'invalid'); }
    } catch (e) {
      if (e.name==='TypeError'||e.name==='AbortError') throw failure(source,'unreadable');
      throw e;
    } finally { clearTimeout(timer); }
  }
  function termNow() {
    const date=Model.dateKey(), year=Number(date.slice(0,4)), month=Number(date.slice(5,7));
    return {year:month>=9?year:year-1, part:month>=9||month===1?3:month>=7?16:12};
  }
  const who = () => share('profile', async () => {
    const {data}=await request('canvas',apiBase+'users/self/profile');
    if (!validId(data?.id)) throw failure('canvas','invalid');
    return data;
  });
  function timetable(year,part) {
    if (!Number.isInteger(year)||year<1980||year>2100||![3,12,16].includes(part)) throw Error('学期无效');
    return share('term/'+year+'/'+part, async () => {
      const {data}=await request('academic',teaching+'/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151', new URLSearchParams({xnm:year,xqm:part,kzlx:'ck'}));
      if (!Array.isArray(data?.kbList)) throw failure('academic','invalid');
      const id=String(data.xsxx?.xh||data.xsxx?.XH||'').trim();
      if (!id) throw failure('academic','invalid');
      return {id,term:{lessons:data.kbList,start:String(data.xqksrq||data.xsxx?.xqksrq||'').slice(0,10)}};
    });
  }
  function state() {
    let academic=access.academic;
    if (profile && student && ![profile.login_id,profile.sis_user_id].some(v=>String(v||'')===student)) academic='mismatch';
    return {browserDirect:true, connected:!!profile, user:profile?String(profile.id):student?'academic-'+student:'',
      authMode:'browserDirect', canvasStatus:access.canvas, academicStatus:academic};
  }
  async function check(sources) {
    const generation=epoch;
    await Promise.all(sources.map(async source=>{
      try {
        if (source==='canvas') {
          const value=await who();
          if (generation!==epoch) return;
          profile=value;
        } else {
          const {year,part}=termNow(), row=await timetable(year,part);
          if (generation!==epoch) return;
          student=row.id;
        }
        access[source]='ready';
      } catch (e) {
        if (generation!==epoch) return;
        if (source==='canvas') profile=null; else student=null;
        access[source]=e.kind||'unreadable';
      }
    }));
    return state();
  }
  const paths=/^(?:courses(?:\/\d+\/(?:assignments(?:\/\d+)?|assignment_groups|tabs|files|folders|enrollments))?|folders\/\d+\/files|users\/self\/(?:todo|enrollments)|calendar_events|files\/\d+)$/;
  async function api({path,list}) {
    const base=new URL(path,apiBase);
    if (!base.href.startsWith(apiBase)||!paths.test(base.pathname.slice('/api/v1/'.length))) throw Error('Canvas 资源地址无效');
    if (!list) return (await request('canvas',base)).data;
    base.searchParams.set('per_page','100');
    let next=base;const seen=new Set(),rows=[];
    while (!seen.has(next.href) && seen.size<1000) {
      seen.add(next.href);
      const {data,link}=await request('canvas',next);
      if (!Array.isArray(data)) throw failure('canvas','invalid');
      rows.push(...data);
      const match=link?.match(/<([^>]+)>\s*;\s*rel="next"/);
      if (!match) {
        if (!link && data.length>=100) throw Error('Canvas 未提供可读取的分页信息，无法确认列表完整。');
        return rows;
      }
      next=new URL(match[1],next);
      if (next.origin!==canvas||next.pathname!==base.pathname||next.username||next.password) throw Error('Canvas 分页地址无效');
    }
    throw Error('Canvas 分页异常');
  }
  async function grades(roster=false) {
    const rows=[];
    for (let page=1;page<=200;page++) {
      const form=new URLSearchParams({xnm:'',xqm:'',_search:'false','queryModel.showCount':100,
        'queryModel.currentPage':page,'queryModel.sortName':'','queryModel.sortOrder':'asc'});
      if(roster)form.set('xh',student);
      const path=roster?'/xkcx/xkmdcx_cxXkmdcxIndex.html?doType=query&gnmkdm=N255010':'/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005';
      const {data}=await request('academic',teaching+path,form);
      if (!Array.isArray(data?.items)) throw failure('academic','invalid');
      if(roster && data.items.some(row=>String(row.xh||row.XH||'').trim()!==student))throw failure('academic','mismatch');
      rows.push(...(roster?data.items.map(({xnm,xqm,kcmc,kch,xf,jxb_id})=>({xnm,xqm,kcmc,kch,xf,jxb_id})):data.items));
      if (data.totalPage!=null?page>=Number(data.totalPage):data.items.length<100) return rows;
    }
    throw Error('教务成绩分页异常');
  }
  async function verifiedTerm(year,part) {
    const row=await timetable(year,part);
    if (!student||row.id!==student||state().academicStatus!=='ready') throw failure('academic','mismatch');
    return row.term;
  }
  async function exams({year,part},id) {
    const path='/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105', rows=[];
    for(let page=1;page<=20;page++){
      const form=new URLSearchParams({xnm:year,xqm:part,ksmcdmb_id:'',kch:'',kc:'',ksrq:'',kkbm_id:'',
        _search:'false','queryModel.showCount':100,'queryModel.currentPage':page,'queryModel.sortOrder':'asc'});
      const {data}=await request('academic',teaching+path,form);
      if(!Array.isArray(data?.items)||data.items.some(row=>!row||typeof row!=='object'))throw failure('academic','invalid');
      for(const row of data.items){
        const student=String(row.xh||row.XH||'').trim();
        if(student&&student!==id)throw failure('academic','mismatch');
        rows.push(Object.fromEntries(Model.examFields.filter(key=>['string','number'].includes(typeof row[key])).map(key=>[key,row[key]])));
      }
      if(data.totalPage!=null?page>=Number(data.totalPage):data.items.length<100)return rows;
    }
    throw Error('教务考试安排分页异常');
  }
  async function canvasRead(op,args) {
    if (op==='api') return api(args);
    if (op==='coursePage') {
      if (!validId(args.course)||!args.slug||/[\\/?#]/.test(args.slug)||['.','..'].includes(args.slug)) throw Error('资源地址无效');
      const {data}=await request('canvas',apiBase+'courses/'+args.course+'/pages/'+encodeURIComponent(args.slug));
      return {name:data.title,html:data.body};
    }
    if (!validId(args.id)) throw Error('资源编号无效');
    const file=await api({path:'files/'+args.id});
    if (file.hidden_for_user||file.locked_for_user) throw Error('此文件当前已锁定');
    const url=new URL(file.url);
    if (![canvas,'https://s3.jcloud.sjtu.edu.cn'].includes(url.origin)||url.username||url.password) throw Error('此文件请在 Canvas 原页打开');
    return {name:file.display_name||file.filename,mime:file['content-type'],size:file.size,blob:await request('canvas',url,undefined,true)};
  }
  async function perform(op,args) {
    const generation=epoch, owner=state().user;
    if (['api','coursePage','file'].includes(op)) {
      if (!profile || String((await who()).id)!==owner) throw Error('Canvas 账号尚未核对，请重新检查连接');
      const data=await canvasRead(op,args);
      if (generation!==epoch||state().user!==owner||String((await who()).id)!==owner) throw Error('Canvas 账号已更改，请重新检查连接');
      return data;
    }
    if (op==='academicImportOnly') return false;
    if (op==='academicSnapshot') return null;
    if (op==='academicSession') return state().academicStatus==='ready';
    if (op==='academicLogin') throw failure('academic',state().academicStatus==='ready'?'login':state().academicStatus);
    if (['lessons','exams','scores','academicCourses','resumeAcademic'].includes(op)) {
      if (state().academicStatus!=='ready') throw failure('academic',state().academicStatus);
      if (op==='lessons') return verifiedTerm(args.year,args.part);
      if(op==='exams'){
        await verifiedTerm(args.year,args.part);
        const rows=await exams(args,student);
        const {year,part}=termNow();
        await verifiedTerm(year,part);
        if(generation!==epoch||owner!==state().user)throw failure('academic','mismatch');
        return rows;
      }
      const {year,part}=termNow(), term=await verifiedTerm(year,part);
      let scores;
      try { scores=await grades(op==='academicCourses'); }
      catch (error) { if (op!=='resumeAcademic') throw error; }
      await verifiedTerm(year,part);
      if (generation!==epoch||owner!==state().user) throw failure('academic','mismatch');
      return op!=='resumeAcademic'?scores:{year,part,term,grades:scores};
    }
    if (op==='campusEvents'||op==='campusConnect') {
      if (!owner||!/^\d{4}-\d\d-\d\d$/.test(args.start)) throw Error('日程请求无效');
      const params=new URLSearchParams({startDate:args.start+' 00:00',endDate:Model.add(args.start,6)+' 23:59',weekly:'false',ids:''});
      const {data}=await request('calendar',calendar+'/api/event/list?'+params);
      if (!data?.success||!Array.isArray(data.data?.events)) throw failure('calendar','invalid');
      if (generation!==epoch||owner!==state().user) throw Error('账号已更改，请刷新');
      return data.data.events;
    }
    if (op==='recordings'||op==='playRecording') throw Error('当前网页没有课堂视频服务的播放授权。');
    throw Error('此操作需要学校提供相应的访问授权。');
  }
  function logout() {
    epoch++;reads.clear();profile=null;student=null;
    access.canvas=access.academic='idle';
  }
  window.DirectSchool={state,check,perform,logout};
})();
