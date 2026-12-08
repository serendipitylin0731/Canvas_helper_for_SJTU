/* Runs on the signed-in SJTU teaching portal. The only network destination is that portal.
   Results are filtered to timetable, exam and grade fields and saved to the student's Downloads. */
(async function exportSJTURecords() {
  if (location.origin !== 'https://i.sjtu.edu.cn') {
    alert('请先登录上海交通大学教学信息服务网，再在学校页面运行此书签。');
    return;
  }
  if (!confirm('从当前教务账号导出各学期课表、考试和成绩到本机 JSON 文件？')) return;
  const note = document.createElement('aside');
  note.textContent = '正在读取教务成绩…';
  Object.assign(note.style, {position:'fixed',top:'12px',left:'12px',padding:'12px',background:'#fff',color:'#222',border:'1px solid #bbb',zIndex:'2147483647'});
  document.body.append(note);
  const query = async (path, params, key) => {
    const r = await fetch(path, {method:'POST',credentials:'same-origin',headers:{'X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams(params)});
    if (!r.ok || r.redirected || r.headers.get('sessionstatus') === 'timeout') throw Error('教务会话已过期，请重新登录');
    const data = await r.json();
    if (!Array.isArray(data[key])) throw Error('教务网未返回所需数据');
    return data;
  };
  const pick = (row,keys) => {
    const result={};
    for(const k of keys)if(typeof row[k]==='string'||typeof row[k]==='number')result[k]=row[k];
    return result;
  };
  async function exams(year,part,student){
    const path='/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105';
    const fields='kcmc kch kssj ksrq ksmc cdxqmc xqmc cdmc zwh ksfs ksbz bz1'.split(' '),rows=[];
    for(let page=1;page<=20;page++){
      const data=await query(path,{xnm:year,xqm:part,ksmcdmb_id:'',kch:'',kc:'',ksrq:'',kkbm_id:'',
        _search:'false','queryModel.showCount':100,'queryModel.currentPage':page,'queryModel.sortOrder':'asc'},'items');
      for(const row of data.items){
        const owner=String(row.xh||row.XH||'').trim();
        if(student&&owner&&owner!==student)throw Error('教务账号已切换');
        rows.push(pick(row,fields));
      }
      if(data.totalPage!=null?page>=Number(data.totalPage):data.items.length<100)return rows;
    }
    throw Error('教务考试安排分页异常');
  }
  try {
    const grades = [];
    for (let page=1;page<=200;page++) {
      const data = await query('/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005',{xnm:'',xqm:'',_search:'false','queryModel.showCount':'100','queryModel.currentPage':page,'queryModel.sortName':'','queryModel.sortOrder':'asc'},'items');
      grades.push(...data.items.map(r=>pick(r,['kcmc','cj','xf','jd','xnm','xqm','xnmmc','xqmmc','kch','jxb_id'])));
      if (data.totalPage!=null ? page>=Number(data.totalPage) : data.items.length<100) break;
      if (page===200) throw Error('教务成绩分页异常');
    }
    const date=new Date(), last=date.getMonth()>=8?date.getFullYear():date.getFullYear()-1;
    const known=[];
    for(const g of grades){const year=Number(g.xnm);if(year>=1980&&year<=last)known.push(year);}
    const initial=String(Math.min(last,...known));
    const first=prompt('从哪一学年开始导出课表？例如 2023 表示 2023–2024 学年。',initial);
    if (first===null) return;
    if (!/^\d{4}$/.test(first)||Number(first)<1980||Number(first)>last) throw Error('起始学年无效');
    const terms={}, missing=[], missingExams=[];let student='';
    for(let year=Number(first);year<=last;year++) for(const part of [3,12,16]) {
      note.textContent='正在读取 '+year+'–'+(year+1)+' 学年'+({3:'秋',12:'春',16:'夏'}[part])+'季课表…';
      try {
        const t=await query('/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151',{xnm:year,xqm:part,kzlx:'ck'},'kbList');
        const owner=String(t.xsxx?.xh||t.xsxx?.XH||'').trim();
        if(student&&owner&&student!==owner)throw Error('教务账号已切换');
        student=owner||student;
        terms[year+'-'+part]={start:String(t.xqksrq||t.xsxx?.xqksrq||'').slice(0,10),lessons:t.kbList.map(r=>pick(r,['kcmc','kch','xf','jxb_id','jxbmc','xqj','jcs','jc','zcd','cdmc','xm','xqmc']))};
      } catch(e) {if(e.message==='教务账号已切换')throw e;missing.push(year+'-'+part);}
    }
    if (!Object.keys(terms).length) throw Error('未能读取课表，请检查教务登录状态');
    let examCount=0;
    for(const [key,entry] of Object.entries(terms)){
      const [year,part]=key.split('-').map(Number);
      note.textContent='正在读取 '+key+' 学期考试安排…';
      try{entry.exams=await exams(year,part,student);examCount+=entry.exams.length;}
      catch(e){if(e.message==='教务账号已切换')throw e;missingExams.push(key);}
    }
    let courses;
    if(student){
      note.textContent='正在读取个人选课名单…';
      courses=[];
      for(let page=1;page<=200;page++){
        const data=await query('/xkcx/xkmdcx_cxXkmdcxIndex.html?doType=query&gnmkdm=N255010',
          {xnm:'',xqm:'',xh:student,'queryModel.showCount':100,'queryModel.currentPage':page},'items');
        if(data.items.some(r=>String(r.xh||r.XH||'').trim()!==student))throw Error('教务账号已切换');
        courses.push(...data.items.map(r=>pick(r,['kcmc','xf','xnm','xqm','kch','jxb_id'])));
        if(data.totalPage!=null?page>=Number(data.totalPage):data.items.length<100)break;
        if(page===200)throw Error('教务选课名单分页异常');
      }
    }
    const blob=new Blob([JSON.stringify({format:'sjtu-canvas-helper-academic-1',exportedAt:new Date().toISOString(),grades,terms,courses})],{type:'application/json'});
    const object=URL.createObjectURL(blob), a=document.createElement('a');
    a.href=object;a.download='交大教务数据.json';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(object),5000);
    alert('已导出 '+grades.length+' 条成绩、'+Object.keys(terms).length+' 个学期课表和 '+examCount+' 条考试安排。请回到 Canvas Helper 导入文件。'+
      (missing.length?'未获取课表的学期：'+missing.join('、'):'')+(missingExams.length?'未获取考试的学期：'+missingExams.join('、'):''));
  } catch(e) {alert('教务导出失败：'+e.message);}
  finally {note.remove();}
})()
