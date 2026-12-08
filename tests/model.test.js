const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('../app/src/main/assets/model.js');
const now=Date.parse('2026-12-01T16:00:00Z'), at=min=>new Date(now+min*60000).toISOString();

test('teaching portal exams follow the official date and time and replace matching calendar copies',()=>{
  const row={kcmc:'数据结构',kch:'CS0001',kssj:'2026-12-08（１０:００－１２:００）',
    cdxqmc:'闵行',cdmc:'东上院 302',zwh:'15',ksmc:'期末考试',ksfs:'闭卷',ksbz:'带学生证'};
  const [exam,pending]=M.examEvents([row,row,{kcmc:'补考',ksrq:'2026-12-09'},{kcmc:'无效',kssj:'2026-02-30(10:00-12:00)'}],'2026-3');
  assert.deepEqual([exam.date,exam.startMinute,exam.endMinute,exam.room,exam.seat,exam.note],
    ['2026-12-08',600,720,'闵行 东上院 302','15','带学生证']);
  assert.equal(M.dayTimeline([exam]).blocks[0].label,'10:00–12:00');
  assert.equal(pending.time,'时间待定');
  assert.equal(M.dayTimeline([pending]).other.length,1);
  const campus=M.campusEvents([
    {title:'【考试】数据结构',startTime:'2026-12-08 10:00:00',endTime:'2026-12-08 12:00:00'},
    {title:'考试：数据结构',startTime:'2026-12-08 15:00:00',endTime:'2026-12-08 17:00:00'},
    {title:'复习数据结构',startTime:'2026-12-08 10:00:00',endTime:'2026-12-08 12:00:00'},
  ],'2026-12-07','2026-12-13');
  assert.deepEqual(M.campusExtras(campus,[],{}, {},[exam]).map(e=>e.title),['考试：数据结构','复习数据结构']);
});

test('deadline transitions at precisely one and three days',()=>{
  for(const [minutes,tone,label] of [[1440,'urgent','剩 24 小时 0 分钟'],[1441,'soon','剩 1 天 1 小时'],[4320,'soon','剩 3 天 0 小时']]){
    assert.deepEqual(M.due(at(minutes),now),{tone,label});
  }
  assert.equal(M.due(at(4321),now).tone,'calm');
  assert.equal(M.due(at(0),now,'未提交').tone,'late');
  assert.equal(M.due(at(0),now).tone,'plain');
  assert.equal(M.due(null,now).tone,'plain');
});
test('deadlines between one and three days split rounded hours into days and hours',()=>{
  for(const [minutes,expected] of [[2820,'1 天 23 小时'],[2879,'2 天 0 小时'],
    [2880,'2 天 0 小时'],[3180,'2 天 5 小时']]){
    const label='剩 '+expected;
    assert.deepEqual(M.due(at(minutes),now,'未提交'),{label,tone:'soon'});
    assert.deepEqual(M.due(at(minutes),now,'已提交'),{label,tone:'plain'});
  }
});
test('within a day deadlines show hours and minutes rounded up to the next minute',()=>{
  for(const [minutes,expected] of [
    [0.01,'0 小时 1 分钟'],[35,'0 小时 35 分钟'],[59.5,'1 小时 0 分钟'],
    [60,'1 小时 0 分钟'],[60.01,'1 小时 1 分钟'],[185,'3 小时 5 分钟'],
    [1439,'23 小时 59 分钟']
  ]){
    assert.deepEqual(M.due(at(minutes),now,'未提交'),{label:'剩 '+expected,tone:'urgent'});
    assert.deepEqual(M.due(at(minutes),now,'已提交'),{label:'剩 '+expected,tone:'plain'});
  }
});
test('Shanghai date and Monday span UTC and year boundaries',()=>{
  assert.equal(M.dateKey(now),'2026-12-02');
  assert.equal(M.monday('2027-01-01'),'2026-12-28');
  assert.equal(M.add('2024-02-28',1),'2024-02-29');
});
test('teaching week expressions support lists, ranges and parity',()=>{
  assert.deepEqual(M.weeks('1-7周(单),8-12周(双),15周'),[1,3,5,7,8,10,12,15]);
  assert.deepEqual(M.weeks('2,4,6-10周（双）'),[2,4,6,8,10]);
});
test('calendar merges semesters by actual date, honors overrides and teaching days',()=>{
  const row={kcmc:'示例课程',xm:'任课教师',cdmc:'东上院',jcs:'3-4',xqj:'3',zcd:'1-16周(单)'};
  const data={'2026-3':{lessons:[row]},'2025-12':{lessons:[{...row,kcmc:'另一学期'}]}};
  const result=M.eventsForWeek(data,{},'2026-09-14');
  assert.equal(result.length,1);assert.equal(result[0].date,'2026-09-16');assert.equal(result[0].time,'第 3–4 节');
  assert.equal(M.eventsForWeek(data,{},'2026-09-21').length,0);
  assert.equal(M.eventsForWeek(data,{'2026-3':'2026-09-21'},'2026-09-21')[0].date,'2026-09-23');
  assert.equal(M.eventsForWeek(data,{},'2026-03-02')[0].title,'另一学期');
});
test('dashboard keeps undated work after urgent items and resolves course term names',()=>{
  const items=M.todoRows([{assignment:{name:'无日期'}},{assignment:{name:'后',due_at:at(31)}},{assignment:{name:'先',due_at:at(2)}}]);
  assert.deepEqual(items.map(t=>t.title),['先','后','无日期']);
  assert.equal(M.termKey('2025-2026 Summer'),'2025-16');
  assert.equal(M.termKey('2026-2027学年秋季学期'),'2026-3');
});
test('2026 public holiday substitution crosses teaching weeks',()=>{
  const rows={'2026-3':{lessons:[{kcmc:'示例',xqj:5,zcd:'3周',jcs:'1-2'}]}};
  assert.equal(M.eventsForWeek(rows,{},'2026-09-14')[0].date,'2026-09-20');
  assert.equal(M.eventsForWeek(rows,{},'2026-10-02').length,0);
});

test('portal period formats keep contiguous runs and gaps from cached semesters',()=>{
  const base={xqj:1,zcd:'1周'};
  const lessons=[{jcs:'第１、２、４～６节'},{jc:'(11-12-13节)'},{jcs:'待定',jc:'3节'},
    {jcs:'未排'},{jcs:'8-7'},{jcs:'1000000000'}].map((row,i)=>({...base,...row,kcmc:String(i)}));
  const events=M.eventsForWeek({'2026-3':{lessons}}, {}, '2026-09-14')
    .sort((a,b)=>a.title.localeCompare(b.title));
  assert.deepEqual(events.map(e=>e.periods),[
    [{first:1,last:2},{first:4,last:6}],[{first:11,last:13}],[{first:3,last:3}],[],[],[]
  ]);
  assert.equal(events[0].time,'第 1–2、4–6 节');
});
test('weekly clock layout preserves separate course periods, overlapping events and the evening bell',()=>{
  const periods=(...ranges)=>ranges.map(([first,last])=>({first,last}));
  const a={title:'A',periods:periods([1,3],[11,13])},b={title:'B',periods:periods([2,4])};
  const meeting={title:'社团',startMinute:600,endMinute:615},other={time:'全天'};
  const {blocks,other:unslotted}=M.dayTimeline([meeting,b,a,other]);
  assert.deepEqual(blocks.map(v=>[v.event.title,v.label,v.column,v.columns]),[
    ['A','08:00–10:45',0,3],['B','08:55–11:40',1,3],['社团','10:00–10:15',2,3],['A','18:00–20:20',0,1]
  ]);
  assert.deepEqual(unslotted,[other]);
});
test('short appointments keep exact time and separate labels at the bottom of the clock',()=>{
  const {blocks}=M.dayTimeline([{title:'甲',startMinute:1376,endMinute:1378},{title:'乙',startMinute:1378,endMinute:1381}]);
  assert.deepEqual(blocks.map(b=>[b.label,b.displayStart,b.displayEnd,b.column,b.columns]),[
    ['22:56–22:58',1360,1380,0,2],['22:58–23:01',1360,1380,1,2]
  ]);
});

test('extra room for wrapped cards affects lanes without changing real event times',()=>{
  const lesson={title:'窄栏里的多行课程',periods:[{first:1,last:1}]};
  const meeting={title:'相邻日程',startMinute:535,endMinute:550};
  const sizes=new Map([[lesson,90],[meeting,45]]);
  const {blocks}=M.dayTimeline([lesson,meeting],sizes);
  assert.deepEqual(blocks.map(b=>[b.label,b.start,b.end,b.displayEnd-b.displayStart,b.column,b.columns]),[
    ['08:00–08:45',480,525,90,0,2],['08:55–09:10',535,550,45,1,2]
  ]);
});

test('assignment grades use earned points followed by possible points',()=>{
  const format=(score,possible,grade,grading_type)=>M.assignmentScore({points_possible:possible,grading_type,submission:{score,grade}});
  assert.equal(format(96,100,'A','letter_grade'),'96/100');
  assert.equal(format(48,50,'96%','percent'),'48/50');
  assert.equal(format(0,100,'0'),'0/100');
  assert.equal(format(1.25,0,'1.25'),'1.25/0');
  assert.equal(format(12.5,null,'12.5'),'12.5');
  assert.equal(format(null,25,'12.50','points'),'12.5/25');
  assert.equal(format(null,50,'96%','percent'),'96%');
  assert.equal(format(null,100,undefined),'未评分');
  assert.equal(M.assignmentScore({points_possible:100,submission:{excused:true}}),'已免交');
});

test('refresh selects the teaching terms for the displayed dates, including historical and overlapping terms',()=>{
  assert.deepEqual(M.termsForDates('2026-07-03',true,{},{}),['2025-12']);
  assert.deepEqual(M.termsForDates('2026-07-06',true,{},{}),['2025-16']);
  assert.deepEqual(M.termsForDates('2028-10-01',false,{},{}),['2028-3']);
  const terms={'2025-12':{start:'2026-03-02',lessons:[{xqj:1,zcd:'19周',jcs:'1-2'}]}};
  assert.deepEqual(new Set(M.termsForDates('2026-07-06',true,terms,{})),new Set(['2025-12','2025-16']));
});

test('course file folders use Canvas parent IDs, including after moves and access changes',()=>{
  const folder=(id,parent_folder_id,name,extra={})=>({id,parent_folder_id,name,...extra});
  const root=folder(1,null,'course files'),a=folder(2,1,'讲义',{position:2}),b=folder(3,1,'实验',{position:1});
  const first=folder(4,2,'第一周'),second=folder(5,3,'第一周'),hidden=folder(6,1,'未发布',{hidden_for_user:true});
  const rows=[second,hidden,root,a,first,b];
  const locate=(...ids)=>M.courseFolder(rows,ids.map(id=>({id})));
  assert.deepEqual(locate().children.map(f=>f.id),[3,2]);
  assert.deepEqual(locate(2).children,[first]);
  assert.deepEqual(locate('2','4').trail,[{id:2,name:'讲义'},{id:4,name:'第一周'}]);
  assert.deepEqual(locate(2,4).children,[]);
  first.parent_folder_id=3;first.name='补充';
  assert.deepEqual(locate(2,4).trail,[{id:3,name:'实验'},{id:4,name:'补充'}]);
  b.locked_for_user=true;
  assert.equal(locate(2,4).folder.id,2);
  b.locked_for_user=false;rows.splice(rows.indexOf(second),1);
  assert.equal(locate(3,5).folder.id,3);
  assert.equal(locate(6).folder.id,1);
  assert.equal(M.courseFolder([],[]).folder,null);
});

test('numbered folders sort by each number in their names, including after a refresh',()=>{
  const root={id:1,parent_folder_id:null};
  const folders=['第10讲 例1','第２讲 例11','第1讲 例1','第2讲 例2'].map((name,i)=>({id:10+i,parent_folder_id:1,position:i,name}));
  for(const rows of [folders,[...folders].reverse()]){
    assert.deepEqual(M.courseFolder([root,...rows],[]).children.map(f=>f.id),[12,13,11,10]);
  }
  assert.deepEqual(['11','1','10','2'].sort(M.compareNames),['1','2','10','11']);
  assert.equal(M.compareNames('02','2'),0);
});

test('dashboard keeps deadlines first and sorts numbered titles within a deadline',()=>{
  const early='2026-09-01T08:00:00Z',late='2026-09-02T08:00:00Z';
  const rows=[[1,null],[10,late],[11,early],[2,late]].map(([number,due_at])=>({title:'作业'+number,due_at}));
  assert.deepEqual(M.todoRows(rows).map(row=>row.title),['作业11','作业2','作业10','作业1']);
});

test('classifies submitted and graded work before dates and distinguishes availability start from end',()=>{
  const now=Date.parse('2026-12-02'),past='2026-12-01',future='2026-12-05';
  for(const [row,expected] of [[{lock_at:future},'进行中'],[{lock_at:past},'已截止'],[{unlock_at:past},'未设截止日期'],
    [{due_at:past,lock_at:future},'已截止'],[{due_at:past,submission:{workflow_state:'submitted'}},'已提交'],
    [{due_at:past,submission:{score:0}},'已评分']])assert.equal(M.assignmentStatus(row,now),expected);
  assert.equal(M.deadline({due_at:past,lock_at:future}),past);
});
test('timeline clips intervals to 06–23 and reuses lanes after clashes',()=>{
  const {blocks,other}=M.dayTimeline([{title:'课',periods:[{first:1,last:2}]},{title:'会',startMinute:510,endMinute:560},
    {title:'晚',startMinute:1350,endMinute:1420},{title:'早',startMinute:240,endMinute:300},{title:'全天'}]);
  assert.deepEqual(blocks.map(b=>[b.start,b.end,b.columns,b.column]),[[480,580,2,0],[510,560,2,1],[1350,1380,1,0]]);
  assert.equal(other.length,2);
});

test('campus timetable yields to the official term; independent and older calendar entries are retained',()=>{
  const mon='2026-09-14',wed=M.add(mon,2);
  const terms={'2026-3':{start:mon,lessons:[{kcmc:'工程数学',kch:'MA101',xqj:3,zcd:'1周',jcs:'1-2'}]}};
  const scheduled=M.eventsForWeek(terms,{},wed);
  const row=(title,day,range,fields={})=>({title,startTime:day+' '+range[0],endTime:day+' '+range[1],...fields});
  const slot=['08:00','09:40'];
  const rows=M.campusEvents([
    row('工程数学',wed,slot),row('工程数学',mon,slot),
    row('旧排课名',mon,['14:10','15:10'],{calendarName:'本科课表'}),
    row('旧课程代码项',wed,['14:10','15:10'],{courseCode:'MA101'}),
    row('工程数学',wed,slot,{eventId:'meeting',calendarName:'会议'}),
    row('工程数学答疑',wed,slot),row('全天开放',wed,slot,{allDay:true}),
    row('不同教室',wed,slot,{location:'A'}),row('不同教室',wed,slot,{location:'B'}),
    row('工程数学',wed,['20:35','21:00'],{calendarName:'个人日程'}),
    row('工程数学',wed,['11:10','12:00'])
  ],mon,M.add(mon,6));
  const extra=M.campusExtras(rows,scheduled,terms,{});
  assert.deepEqual(extra.map(e=>e.title),['工程数学','工程数学答疑','全天开放','不同教室','不同教室','工程数学']);
  assert.equal(extra[0].kind,'other');assert.equal(extra.at(-1).startMinute,1235);
  assert.deepEqual(M.campusExtras(rows,[],{'2025-3':{lessons:[]}},{}),rows);
  assert.equal(M.campusExtras([{date:wed,startMinute:480,endMinute:580,title:'工程数学'}],scheduled,terms,{}).length,0);
  const empty={'2026-3':{start:mon,lessons:[]}};
  assert.equal(M.campusExtras([rows[2]],[],empty,{}).length,0);
});

test('only overdue outstanding submissions have the red deadline state, including availability cutoffs',()=>{
  for(const [submission,status] of [
    [{workflow_state:'unsubmitted'},'未提交'],[{submitted_at:at(-5),missing:true},'已提交'],
    [{workflow_state:'pending_review'},'已提交'],[{score:0},'已评分'],[{excused:true,missing:true},'已免交'],
    [{score:0,missing:true},'未提交'],[{workflow_state:'graded',late_policy_status:'missing'},'未提交'],
    [undefined,'提交状态待确认']]){
    const a={lock_at:at(0),submission};
    assert.equal(M.submissionStatus(a),status);
    assert.equal(M.due(M.deadline(a),now,status).tone,status==='未提交'?'late':'plain');
  }
  assert.equal(M.submissionStatus({submission_types:['none'],submission:{workflow_state:'unsubmitted'}}),'无需提交');
});

test('home enriches the matching course todo with the student submission without adding unrelated work',()=>{
  const byCourse=new Map([[1,{name:'课程',assignments:[
    {id:2,submission:{submitted_at:at(-2)},due_at:at(-1)},
    {id:3,submission:{workflow_state:'unsubmitted'},due_at:at(-1)},
    {id:4,lock_at:'2099-01-01',name:'可用期'}
  ]}]]);
  const rows=M.todoRows([{course_id:1,assignment:{id:2,name:'作业'}},{course_id:8,assignment:{id:2}},
    {course_id:1,assignment:{id:3,name:'待交'}}],byCourse);
  assert.equal(rows.length,4);
  assert.equal(M.submissionStatus(rows.find(r=>r.title==='作业').a),'已提交');
  assert.equal(M.submissionStatus(rows.find(r=>r.title==='待交').a),'未提交');
  assert.equal(M.submissionStatus(rows.find(r=>r.c===8).a),'提交状态待确认');
});

test('grade colors use the actual denominator, with inclusive 60 and 75 percent boundaries',()=>{
  for(const [score,total,expected] of [['11.99/20',null,'score-low'],['12/20',null,'score-warning'],
    ['14.99/20',null,'score-warning'],['15/20',null,''],[0,100,'score-low'],[60,100,'score-warning'],
    ['74.9%',null,'score-warning'],['75％',null,''],['0/0',null,''],['5',null,''],['A',100,''],['已免交',100,'']])
    assert.equal(M.scoreTone(score,total),expected,String(score));
});

test('semester credits include enrollments while GPA uses only published, credit-weighted points',()=>{
  const row=(code,credits,extra={})=>({kcmc:'课程 '+code,kch:code,xf:credits,xnm:'2026',xqm:'3',...extra});
  const a=row('A',2,{jxb_id:'s1'}),b=row('B',1),c=row('C',2.5),d=row('D',1),e=row('E',1);
  const roster=[a,a,b,c,d,e,row('A',2,{xqm:12}),row('E',1,{xnm:2025})];
  const scores=[{...a,cj:96,jd:'4.3'},{...b,cj:52,jd:0},{...d,cj:'P',jd:'4'}, {...e,cj:77}];
  const terms=M.semesterGrades(scores,roster);
  assert.deepEqual(terms.map(t=>t.key),['2026-12','2026-3','2025-3']);
  assert.equal(terms[0].gpa,'-');
  const t=terms[1];assert.equal(t.courses.length,5);
  assert.equal(t.gpa,'2.87');assert.equal(t.credits,7.5);
  assert.equal(t.courses.find(x=>x.code==='B').points,0);
  assert.equal(t.courses.find(x=>x.code==='C').grade,null);
  assert.equal(t.courses.find(x=>x.code==='D').points,null);
  assert.equal(t.courses.find(x=>x.code==='E').points,null);
  assert.equal(M.semesterGrades([...scores,{...c,cj:89,jd:3.7}],roster)[1].gpa,'3.25');
});
