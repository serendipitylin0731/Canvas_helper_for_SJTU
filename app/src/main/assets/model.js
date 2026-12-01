'use strict';
const Model = (() => {
  const day = 86400000;
  const dateFmt = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false});
  // Official SJTU teaching calendars. Canvas enrollment start_at can precede week one by a month.
  const starts = {'2024-3':'2024-09-16','2024-12':'2025-02-17','2024-16':'2025-06-23',
    '2025-3':'2025-09-15','2025-12':'2026-03-02','2025-16':'2026-07-06','2026-3':'2026-09-14'};
  function dateKey(time = Date.now()) { return new Date(+new Date(time)+8*3600000).toISOString().slice(0,10); }
  function add(date,n) { return new Date(Date.parse(date+'T00:00:00Z')+n*day).toISOString().slice(0,10); }
  function weekday(date) { return (new Date(date+'T00:00:00Z').getUTCDay()+6)%7; }
  function monday(date) { return add(date,-weekday(date)); }
  function due(value, now=Date.now()) {
    const ms = Date.parse(value)-now;
    if(!Number.isFinite(ms)) return {label:'未设截止日期',tone:'plain'};
    if(ms<=0) return {label:'已截止 · '+dateFmt.format(new Date(value)),tone:'late'};
    if(ms<=day) return {label:'剩 '+Math.ceil(ms/60000)+' 分钟',tone:'urgent'};
    if(ms<=3*day) return {label:'剩 '+Math.ceil(ms/3600000)+' 小时',tone:'soon'};
    return {label:dateFmt.format(new Date(value)),tone:'calm'};
  }
  function weeks(raw) {
    const set = new Set();
    // In "1,3,5-11周(单),14-16周" the parity qualifier belongs to the preceding group.
    const groups = String(raw||'').replace(/\s+/g,'').replace(/[，、]/g,',').replace(/[（]/g,'(').replace(/[）]/g,')')
      .match(/(?:\d+(?:[-~至]\d+)?[,，]?)+周?(?:\([单双](?:周)?\))?/g)||[];
    for(const group of groups){
      for(const part of group.match(/\d+(?:[-~至]\d+)?/g)||[]){
        const [lo,hi]=part.split(/[-~至]/).map(Number);
        for(let w=lo;w<=(hi||lo) && w<=55;w++) {
          if(w>0 && !(group.includes('单') && w%2===0) && !(group.includes('双') && w%2===1))set.add(w);
        }
      }
    }
    return [...set].sort((a,b)=>a-b);
  }
  function termKey(name) {
    const m=String(name||'').match(/(20\d{2})\s*[-–—]\s*20\d{2}.*?(fall|autumn|spring|summer|秋|春|夏)/i);
    if(!m)return '';
    return m[1]+'-'+(/^(fall|autumn|秋)$/i.test(m[2])?3:/^(spring|春)$/i.test(m[2])?12:16);
  }
  function termName(key) {
    const [y,p]=key.split('-').map(Number);
    return y+'–'+(y+1)+' '+({3:'秋季',12:'春季',16:'夏季'}[p]||'');
  }
  // Regular undergraduate calendar, including the university's published 2026 substitutions.
  const holidays=[['2026-01-01','2026-01-03'],['2026-04-04','2026-04-06'],
    ['2026-05-01','2026-05-05'],['2026-06-19','2026-06-21'],['2026-09-25','2026-09-27'],['2026-10-01','2026-10-07']];
  const substitutions={'2026-01-04':'2026-01-02','2026-05-09':'2026-05-04',
    '2026-09-20':'2026-10-02','2026-10-10':'2026-10-06'};
  function eventsForWeek(terms,anchors,date) {
    const first=monday(date),events=[];
    for(const [key,data] of Object.entries(terms)){
      const base=anchors[key]||data.start||starts[key];
      if(!base || !/^\d{4}-\d{2}-\d{2}$/.test(base))continue;
      for(let offset=0;offset<7;offset++){
        const on=add(first,offset);
        if(holidays.some(([from,to])=>on>=from && on<=to))continue;
        const normal=substitutions[on]||on;
        const week=1+Math.floor((Date.parse(normal)-Date.parse(base))/(7*day));
        if(week<1 || week>55)continue;
        for(const row of data.lessons){
          if(Number(row.xqj)!==weekday(normal)+1 || !weeks(row.zcd).includes(week))continue;
          const periods=String(row.jcs||row.jc||'').match(/\d+/g)||[];
          events.push({date:on,title:row.kcmc||'课程',room:row.cdmc||'',teacher:row.xm||'',
            time:periods.length?'第 '+periods.join('–')+' 节':'节次待定',sort:Number(periods[0]||99),term:termName(key),
            code:row.kch||'',section:row.jxbmc||'',weeks:row.zcd,adjusted:normal!==on});
        }
      }
    }
    return events.sort((a,b)=>a.date.localeCompare(b.date)||a.sort-b.sort);
  }
  function distinct(rows){return [...new Map(rows.map(c=>[String(c.id),c])).values()];}
  function assignmentScore(assignment){
    const submission=assignment.submission||{};
    if(submission.excused)return '已免交';
    if(assignment.grading_type==='not_graded')return '不计分';
    const number=value=>value!=null && String(value).trim()!=='' && Number.isFinite(Number(value));
    const grade=String(submission.grade??'').trim();
    const points=number(submission.score)?submission.score:
      ((!assignment.grading_type || assignment.grading_type==='points') && number(grade)?grade:null);
    if(points==null)return grade||'未评分';
    return number(assignment.points_possible)?Number(points)+'/'+Number(assignment.points_possible):String(Number(points));
  }
  function todoRows(rows){
    return rows.map(row=>({a:row.assignment||{},c:row.course_id,name:row.context_name||'课程',url:row.html_url,
      title:row.assignment?.name||row.title||'控制面板事项',due:row.assignment?.due_at||row.due_at||null}))
      .sort((a,b)=>(Date.parse(a.due)||Infinity)-(Date.parse(b.due)||Infinity));
  }
  return {dateKey,add,monday,weekday,starts,termKey,termName,weeks,due,eventsForWeek,distinct,todoRows,dateFmt,assignmentScore};
})();
if(typeof module!=='undefined')module.exports=Model;
