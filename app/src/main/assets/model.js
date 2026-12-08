'use strict';
const Model = (() => {
  const day = 86400000;
  const compareNames = new Intl.Collator('zh-CN', {numeric:true}).compare;
  const byName = (a,b) => compareNames(a.name||'',b.name||'');
  const dateFmt = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false});
  // Official SJTU teaching calendars. Canvas enrollment start_at can precede week one by a month.
  const starts = {'2024-3':'2024-09-16','2024-12':'2025-02-17','2024-16':'2025-06-23',
    '2025-3':'2025-09-15','2025-12':'2026-03-02','2025-16':'2026-07-06','2026-3':'2026-09-14'};
  function dateKey(time = Date.now()) { return new Date(+new Date(time)+8*3600000).toISOString().slice(0,10); }
  function add(date,n) { return new Date(Date.parse(date+'T00:00:00Z')+n*day).toISOString().slice(0,10); }
  function weekday(date) { return (new Date(date+'T00:00:00Z').getUTCDay()+6)%7; }
  function monday(date) { return add(date,-weekday(date)); }
  function hoursMinutes(milliseconds) {
    const minutes=Math.ceil(milliseconds/60000);
    return Math.floor(minutes/60)+' 小时 '+(minutes%60)+' 分钟';
  }
  function due(value, now=Date.now(), submission='提交状态待确认') {
    const ms = Date.parse(value)-now;
    if(!Number.isFinite(ms)) return {label:'未设截止日期',tone:'plain'};
    if(ms<=0){
      const missing=submission==='未提交';
      return {label:(missing?'已截止未交':'已截止')+' · '+dateFmt.format(new Date(value)),tone:missing?'late':'plain'};
    }
    const pending=submission==='未提交'||submission==='提交状态待确认';
    if(ms<=day) return {label:'剩 '+hoursMinutes(ms),tone:pending?'urgent':'plain'};
    if(ms<=3*day){
      const hours=Math.ceil(ms/3600000);
      return {label:'剩 '+Math.floor(hours/24)+' 天 '+(hours%24)+' 小时',tone:pending?'soon':'plain'};
    }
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
  function termsForDates(date,week,terms,anchors,scheduled=eventsForWeek(terms,anchors,date)){
    const first=week?monday(date):date,year=Number(first.slice(0,4));
    const calendar=[];
    for(let y=year-2;y<=year+1;y++){
      for(const [part,estimate] of [[3,y+'-09-01'],[12,(y+1)+'-02-01'],[16,(y+1)+'-07-01']]){
        const key=y+'-'+part;
        calendar.push({key,start:anchors[key]||terms[key]?.start||starts[key]||estimate});
      }
    }
    calendar.sort((a,b)=>b.start.localeCompare(a.start));
    const keys=new Set();
    for(let i=0;i<(week?7:1);i++){
      const d=add(first,i),teaching=substitutions[d]||d;
      keys.add(calendar.find(term=>term.start<=teaching).key);
    }
    // Overlapping teaching calendars can both contribute to the displayed dates.
    for(const lesson of scheduled){
      if(week||lesson.date===date)keys.add(termKey(lesson.term));
    }
    return [...keys].filter(Boolean);
  }
  function periodRanges(raw) {
    const text=String(raw||'').normalize('NFKC').replace(/[第节\s]/g,'').replace(/^\((.*)\)$/,'$1');
    if(!text)return [];
    const periods=new Set();
    for(const part of text.split(/[,、;/]/)){
      // Some exports enumerate every period of a class, e.g. 1-2-3.
      if(/^\d{1,2}(?:-\d{1,2}){2,}$/.test(part)){
        const numbers=part.split('-').map(Number);
        if(numbers.includes(0))return [];
        numbers.forEach(n=>periods.add(n));
        continue;
      }
      const match=/^(\d{1,2})(?:[-~–—至到](\d{1,2}))?$/.exec(part);
      if(!match)return [];
      const first=Number(match[1]),last=Number(match[2]||first);
      if(first<1 || last<first)return [];
      for(let n=first;n<=last;n++)periods.add(n);
    }
    const ranges=[];
    for(const n of [...periods].sort((a,b)=>a-b)){
      const previous=ranges[ranges.length-1];
      if(previous && previous.last===n-1)previous.last=n;
      else ranges.push({first:n,last:n});
    }
    return ranges;
  }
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
          let periods=periodRanges(row.jcs);
          if(!periods.length)periods=periodRanges(row.jc);
          const label=periods.map(({first,last})=>first===last?first:first+'–'+last).join('、');
          events.push({date:on,title:row.kcmc||'课程',room:row.cdmc||'',teacher:row.xm||'',
            periods,time:label?'第 '+label+' 节':'节次待定',sort:periods[0]?.first||99,term:termName(key),
            code:row.kch||'',section:row.jxbmc||'',weeks:row.zcd,adjusted:normal!==on});
        }
      }
    }
    return events.sort((a,b)=>a.date.localeCompare(b.date)||a.sort-b.sort);
  }
  const minutes=(time)=>{const m=/^(\d{2}):(\d{2})$/.exec(time||'');return m&&+m[1]<24&&+m[2]<60?+m[1]*60+(+m[2]):null;};
  const clockLabel=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const examFields=['kcmc','kch','kssj','ksrq','ksmc','cdxqmc','xqmc','cdmc','zwh','ksfs','ksbz','bz1'];
  function examEvents(rows,term){
    const events=new Map();
    for(const row of rows){
      const title=String(row.kcmc||'').trim();
      const schedule=String(row.kssj||'').normalize('NFKC');
      const date=(schedule.match(/\b\d{4}-\d\d-\d\d\b/)||String(row.ksrq||'').match(/^\d{4}-\d\d-\d\d\b/))?.[0];
      if(!title||!date||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)continue;
      const range=schedule.match(/\b(\d\d:\d\d)\s*[-–—~至]\s*(\d\d:\d\d)\b/);
      const start=minutes(range?.[1]),end=minutes(range?.[2]),timed=start!=null&&end!=null&&start<end;
      const campus=String(row.cdxqmc||row.xqmc||'').trim(),room=String(row.cdmc||'').trim();
      const id='exam/'+JSON.stringify([row.kch||title,row.ksmc||'',date,timed?start:null]);
      events.set(id,{id,date,title,kind:'exam',source:'教务考试安排',examTerm:term,courseCode:row.kch||'',
        room:room.startsWith(campus)?room:[campus,room].filter(Boolean).join(' '),
        seat:String(row.zwh??'').trim(),examName:String(row.ksmc||'').trim(),examMethod:String(row.ksfs||'').trim(),
        note:String(row.ksbz||row.bz1||'').trim(),startMinute:timed?start:null,endMinute:timed?end:null,
        time:timed?clockLabel(start)+'–'+clockLabel(end):'时间待定',sort:timed?start:0});
    }
    return [...events.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.sort-b.sort||compareNames(a.title,b.title));
  }
  // Published SJTU bell schedule. Periods 11–13 taught continuously end at 20:20.
  const bell=[null,[480,525],[535,580],[600,645],[655,700],[720,765],[775,820],[840,885],[895,940],[960,1005],[1015,1060],[1080,1125],[1135,1180],[1190,1235]];
  function dayTimeline(events,cardMinutes){
    const blocks=[],other=[];
    for(const event of events){
      let ranges=event.periods?.map(({first,last})=>[bell[first]?.[0],first===11&&last===13?1220:bell[last]?.[1]])||[];
      if(!ranges.length&&Number.isFinite(event.startMinute))ranges=[[event.startMinute,event.endMinute>event.startMinute?event.endMinute:Math.min(1440,event.startMinute+15)]];
      if(!ranges.some(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&b>360&&a<1380)){other.push(event);continue;}
      for(const [a,b] of ranges){
        const start=Math.max(360,a),end=Math.min(1380,b);
        if(!(end>start))continue;
        // Reserve room for the text while keeping the real interval for the card's marker.
        const minimum=Math.min(1020,Math.max(20,cardMinutes?.get(event)||0));
        const displayEnd=Math.min(1380,Math.max(end,start+minimum)),displayStart=Math.min(start,displayEnd-minimum);
        const label=!event.periods?.length&&!(event.endMinute>event.startMinute)?clockLabel(a):clockLabel(a)+'–'+clockLabel(b);
        blocks.push({event,start,end,displayStart,displayEnd,label});
      }
    }
    blocks.sort((a,b)=>a.displayStart-b.displayStart||a.start-b.start||b.end-a.end||compareNames(a.event.title,b.event.title));
    let group=[],lanes=[];
    function finish(){for(const block of group)block.columns=lanes.length;group=[];lanes=[];}
    for(const block of blocks){
      if(lanes.every(end=>end<=block.displayStart))finish();
      let col=lanes.findIndex(end=>end<=block.displayStart);if(col<0)col=lanes.length;
      lanes[col]=block.displayEnd;block.column=col;group.push(block);
    }
    finish();return {blocks,other};
  }
  const courseKey=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  const courseTag=/^[【\[](课程|课表|上课)[】\]]\s*/u;
  function campusKind(row){
    const labels=[row.calendarName,row.sourceName,row.eventType,row.src].map(courseKey);
    if(/^(?:[【\[]考试[】\]]|考试\s*[：:])|考试$/.test(row.title||'')||labels.some(t=>/考试|exam/.test(t)))return 'exam';
    if(/^[【\[](会议|讲座|活动|预约)[】\]]/.test(row.title||'')||labels.some(t=>/会议|活动|讲座|预约|个人|meeting|appointment/.test(t)))return 'other';
    if(labels.some(t=>/^(?:(?:我的|本学期|本科生?|研究生|教务|教学)?(?:课程表?|课表|课程日历|课程日程|课程安排|教学安排|上课)|course|class|timetable)$/.test(t))||courseTag.test(row.title||''))return 'course';
    return '';
  }
  // A term with a downloaded timetable (even an empty one) can settle cancellations and moved lessons.
  // Older cached calendar rows only carry a title and time. Match those conservatively.
  function campusExtras(rows,lessons,terms,anchors,exams=[]){
    const days=new Map();
    return rows.filter(event=>{
      const kind=event.kind==='exam'?event.kind:campusKind(event);
      if(kind==='exam'){
        const title=courseKey(event.title).replace(/^(?:\[考试\]|【考试】|考试:)|考试$/g,'');
        const duplicate=exams.some(e=>e.date===event.date&&e.startMinute===event.startMinute&&
          ((event.courseCode&&courseKey(event.courseCode)===courseKey(e.courseCode))||title===courseKey(e.title)));
        if(duplicate)return false;
        return true;
      }
      if(event.kind==='other')return true;
      if(!days.has(event.date)){
        const keys=termsForDates(event.date,false,terms,anchors,lessons);
        const records=keys.map(key=>terms[key]).filter(record=>Array.isArray(record?.lessons));
        const titles=new Set(),codes=new Set();
        for(const record of records)for(const r of record.lessons){
          if(r.kcmc)titles.add(courseKey(r.kcmc));
          if(r.kch)codes.add(courseKey(r.kch));
          if(r.jxbmc)codes.add(courseKey(r.jxbmc));
        }
        days.set(event.date,{available:records.length>0,titles,codes,
          today:new Set(lessons.filter(e=>e.date===event.date).map(e=>courseKey(e.title)))});
      }
      const day=days.get(event.date);
      if(!day.available)return true;
      if(event.kind==='course'||(event.courseCode&&day.codes.has(courseKey(event.courseCode))))return false;
      if(!Number.isFinite(event.startMinute))return true;
      const title=courseKey(event.title).replace(/(?:[-·,，]?)第[0-9、,至~–-]+节$/,'');
      const named=day.titles.has(title);
      return !(day.today.has(title)||day.codes.has(title)||(named&&bell.some(slot=>slot?.[0]===event.startMinute)));
    });
  }
  function campusEvents(rows,from,to){
    const items=[],seen=new Set();
    for(const r of rows){
      const start=String(r.startTime||'').replace('T',' '),end=String(r.endTime||start).replace('T',' ');
      const first=start.slice(0,10),last=end.slice(0,10);
      if(!/^\d{4}-\d\d-\d\d$/.test(first)||!/^\d{4}-\d\d-\d\d$/.test(last)||last<from||first>to)continue;
      for(let date=first>from?first:from;date<=last&&date<=to;date=add(date,1)){
        const allDay=r.allDay===true||r.allDay===1||r.allDay==='true'||r.allDay==='1';
        const begin=date===first?minutes(start.slice(11,16)):0,finish=date===last?minutes(end.slice(11,16)):1440;
        if(date>first&&date===last&&finish===0)continue;
        const fallback=JSON.stringify([r.title||r.titleEn,end,r.location||r.locationEn]);
        const id='campus/'+[r.calendarId??'',r.eventId??fallback,start,date].join('/');
        if(seen.has(id))continue;seen.add(id);
        const timed=!allDay&&begin!=null;
        const endMinute=timed&&finish>begin?finish:null;
        items.push({id,date,title:r.title||r.titleEn||'交我办日程',room:r.location||r.locationEn||'',source:'交我办日程',
          kind:campusKind(r),courseCode:r.courseCode||r.kch||'',startMinute:timed?begin:null,endMinute,time:timed?clockLabel(begin)+(endMinute!=null?'–'+clockLabel(endMinute):''):'全天',sort:begin||0});
      }
    }
    return items;
  }
  function distinct(rows){return [...new Map(rows.map(c=>[String(c.id),c])).values()];}
  function courseFolder(folders,trail){
    const visible=folders.filter(f=>!f.hidden_for_user);
    const root=visible.find(f=>f.parent_folder_id==null && !f.locked_for_user);
    if(!root)return {folder:null,trail:[],children:[]};
    const byId=new Map(visible.filter(f=>!f.locked_for_user).map(f=>[String(f.id),f]));
    // Follow Canvas parent IDs again after a refresh: teachers can rename, move or remove a folder.
    let current=root,path=[];
    for(const candidate of [...trail].reverse()){
      const ancestors=[],seen=new Set();
      let folder=byId.get(String(candidate.id));
      while(folder && folder!==root && !seen.has(folder)){
        seen.add(folder);ancestors.push(folder);folder=byId.get(String(folder.parent_folder_id));
      }
      if(folder!==root)continue;
      current=ancestors[0]||root;path=ancestors.reverse();break;
    }
    const children=visible.filter(f=>String(f.parent_folder_id)===String(current.id));
    // A numbered directory is browsed by name. Unnumbered directories can have a teacher-defined order.
    if(children.some(f=>/\p{Nd}/u.test(f.name)))children.sort(byName);
    else children.sort((a,b)=>(a.position??Infinity)-(b.position??Infinity)||byName(a,b));
    return {folder:current,trail:path.map(f=>({id:f.id,name:f.name})),children};
  }
  const assignmentListPath = course => 'courses/'+course+'/assignment_groups?include[]=assignments&include[]=submission&exclude_response_fields[]=description&exclude_response_fields[]=rubric';
  const deadline = a => a.due_at || a.lock_at || null;
  const hasGrade = s => s.score!=null||s.grade!=null&&s.grade!==''||s.workflow_state==='graded';
  function submissionStatus(a){
    const s=a.submission||{};
    if(s.excused)return '已免交';
    if(s.submitted_at||s.workflow_state==='submitted'||s.workflow_state==='pending_review')return '已提交';
    if(a.submission_types?.includes('none')||a.submission_types?.includes('not_graded'))return '无需提交';
    if(s.workflow_state==='unsubmitted'||s.missing===true||s.late_policy_status==='missing')return '未提交';
    if(hasGrade(s))return '已评分';
    return '提交状态待确认';
  }
  function assignmentStatus(a,now=Date.now()){
    const s=a.submission||{};
    if(s.excused||hasGrade(s))return '已评分';
    if(submissionStatus(a)==='已提交')return '已提交';
    const end=deadline(a);
    return end ? (Date.parse(end)<=now?'已截止':'进行中') : '未设截止日期';
  }
  function assignmentScore(assignment){
    const submission=assignment.submission||{};
    if(submission.excused)return '已免交';
    if(assignment.grading_type==='not_graded')return '不计分';
    const number=value=>value!=null && String(value).trim()!=='' && Number.isFinite(Number(value));
    const grade=String(submission.grade??'').trim();
    const points=number(submission.score)?submission.score:
      ((!assignment.grading_type || assignment.grading_type==='points') && number(grade)?grade:null);
    if(points==null)return grade||(submission.workflow_state==='graded'?'成绩待公布':'未评分');
    return number(assignment.points_possible)?Number(points)+'/'+Number(assignment.points_possible):String(Number(points));
  }
  // A course can appear in both the student's enrollment list and the published transcript.
  function semesterGrades(grades,enrollments){
    const terms=new Map(),text=value=>String(value??'').trim();
    const numeric=value=>/^\d+(?:\.\d+)?$/.test(text(value))?Number(value):null;
    function add(row,official){
      const key=text(row.xnm)+'-'+text(row.xqm),name=text(row.kcmc);
      if(!name)return;
      if(!terms.has(key))terms.set(key,{key,label:/^\d{4}-(3|12|16)$/.test(key)?termName(key):
        [row.xnmmc,row.xqmmc].filter(Boolean).join(' ')||'其他学期',courses:[]});
      const list=terms.get(key).courses,section=text(row.jxb_id),code=text(row.kch);
      let course=section && list.find(c=>c.section===section);
      if(!course){
        const matches=list.filter(c=>!(section&&c.section)&&
          (code&&c.code?code===c.code:c.name===name));
        if(matches.length===1)course=matches[0];
      }
      if(!course){course={name,code,section,credits:null,grade:null,points:null};list.push(course);}
      course.code=code||course.code;course.section=section||course.section;
      const credits=numeric(row.xf);if(credits!==null)course.credits=credits;
      const grade=text(row.cj);
      if(official && grade && !/^(?:[-—]+|未(?:公布|出分|评分|录入|评定)|待(?:评定|公布|录入))$/.test(grade)){
        course.name=name;course.grade=grade;
        course.points=/^(?:p(?:ass)?(?:\s*[（(](?:通过|合格)[）)])?|合格|通过|免修)$/i.test(grade)?null:numeric(row.jd);
      }
    }
    for(const row of enrollments)add(row,false);
    for(const row of grades)add(row,true);
    for(const term of terms.values()){
      let credits=0,weighted=0,weight=0,unknown=0;
      for(const course of term.courses){
        if(course.credits===null){unknown++;continue;}
        credits+=course.credits;
        if(course.points!==null){weighted+=course.points*course.credits;weight+=course.credits;}
      }
      term.credits=unknown===term.courses.length?null:Number(credits.toFixed(4));
      term.unknown=unknown;term.gpa=weight?(weighted/weight).toFixed(2):'-';
      term.courses.sort((a,b)=>compareNames(a.name,b.name)||compareNames(a.code,b.code));
    }
    return [...terms.values()].sort((a,b)=>compareNames(b.key,a.key));
  }
  function scoreTone(value,total){
    const match=String(value??'').trim().match(/^(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?)|([%％]))?$/);
    if(!match)return '';
    const maximum=Number(match[2]??(match[3]?100:total));
    if(!(maximum>0))return '';
    const points=Number(match[1])*100;
    return points<60*maximum?'score-low':points<75*maximum?'score-warning':'';
  }
  function todoRows(rows,byCourse=new Map()){
    const indexed=new Map();
    for(const [course,{name,assignments}] of byCourse){
      for(const assignment of assignments)indexed.set(course+'/'+assignment.id,{course_id:course,context_name:name,assignment});
    }
    const combined=rows.map(row=>{
      const key=row.course_id+'/'+row.assignment?.id,match=indexed.get(key);
      indexed.delete(key);
      const a=row.assignment||{};
      const submission=a.submission??row.submission??match?.assignment.submission;
      return {...row,assignment:{...match?.assignment,...a,lock_at:a.lock_at||match?.assignment.lock_at,submission}};
    });
    for(const row of indexed.values()){
      const a=row.assignment;
      if(!a.due_at&&a.lock_at&&assignmentStatus(a)==='进行中')combined.push(row);
    }
    return combined.map(row=>({a:row.assignment,c:row.course_id,name:row.context_name||'课程',url:row.html_url,
      title:row.assignment.name||row.title||'控制面板事项',due:row.assignment.due_at||row.due_at||row.assignment.lock_at||row.lock_at||null}))
      .sort((a,b)=>(Date.parse(a.due)||Infinity)-(Date.parse(b.due)||Infinity)||compareNames(a.title,b.title));
  }
  return {semesterGrades,dayTimeline,minutes,clockLabel,examFields,examEvents,campusEvents,campusExtras,dateKey,add,monday,weekday,starts,termKey,termName,weeks,due,hoursMinutes,eventsForWeek,termsForDates,distinct,courseFolder,todoRows,dateFmt,assignmentScore,scoreTone,assignmentListPath,assignmentStatus,submissionStatus,deadline,compareNames,byName};
})();
if(typeof module!=='undefined')module.exports=Model;
