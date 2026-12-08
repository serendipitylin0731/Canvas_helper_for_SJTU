const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../web/school-export.js'),'utf8');
async function run(origin){
  let file,clicked=false,detached=false;
  const paths=[],alerts=[];
  const body={append(){}};
  const env={
    location:{origin},confirm:()=>true,prompt:()=>String(new Date().getFullYear()-(new Date().getMonth()<8?1:0)),
    alert:t=>alerts.push(t),Blob,URLSearchParams,URL:{createObjectURL(blob){file=blob;return 'blob:fixture';},revokeObjectURL(){}},
    document:{body,createElement:()=>({style:{},remove(){detached=true;},click(){clicked=true;}})},
    setTimeout(){},fetch:async(p,opts)=>{
      paths.push(p);assert.ok(p.startsWith('/')&&!p.startsWith('//'));assert.equal(opts.credentials,'same-origin');
      const grades=p.startsWith('/cjcx/');
      if(p.startsWith('/xkcx/'))assert.equal(opts.body.get('xh'),'student');
      const data=grades?{totalPage:1,items:[{kcmc:'课程 A',cj:'96',xnm:'2026',xqm:'3',sensitive:'excluded'}]}
         :p.startsWith('/kwgl/')?{totalPage:1,items:[{kcmc:'课程 A',xh:'student',kssj:'2026-12-08(10:00-12:00)',zwh:'15',privateField:'excluded'}]}
         :p.startsWith('/xkcx/')?{totalPage:1,items:[{kcmc:'待评分',xh:'student',xf:'2',jxb_id:'section'}]}
        :{xsxx:{XH:'student'},kbList:[{kcmc:'课程 A',xm:'教师',cdmc:'A201',privateField:'excluded'}],xqksrq:'2026-09-07'};
      return {ok:true,headers:{get:()=>null},json:async()=>data};
    }
  };
  await vm.runInNewContext('Array.prototype.filter=function(){return []};\n'+source,env);
  return {paths,alerts,data:file?JSON.parse(await file.text()):null,clicked,detached};
}
test('academic export requests only the signed-in school origin and filters records',async()=>{
  const {paths,data,clicked,detached}=await run('https://i.sjtu.edu.cn');
  assert.equal(paths.length,8);assert.deepEqual(data.courses,[{kcmc:'待评分',xf:'2',jxb_id:'section'}]);assert.ok(clicked&&detached);
  assert.equal(data.format,'sjtu-canvas-helper-academic-1');
  assert.equal(data.grades[0].cj,'96');
  assert.equal(Object.keys(data.terms).length,3);
  assert.equal(Object.values(data.terms)[0].lessons[0].xm,'教师');
  assert.deepEqual(Object.values(data.terms)[0].exams,[{kcmc:'课程 A',kssj:'2026-12-08(10:00-12:00)',zwh:'15'}]);
  assert.doesNotMatch(JSON.stringify(data),/sensitive|privateField|excluded/);
});
test('the grade export bookmark makes no requests on another site',async()=>{
  const {paths,data,alerts}=await run('https://example.test');
  assert.equal(paths.length,0);assert.equal(data,null);assert.ok(alerts.length);
});

test('campus calendar export uses the selected week across the year boundary',async()=>{
  const script=fs.readFileSync(path.join(__dirname,'../web/campus-export.js'),'utf8').replace('__SELECTED_MONDAY__','2026-12-28');
  let selected='2027-01-01',file;
  const requests=[],alerts=[];
  const env={
    location:{origin:'https://calendar.sjtu.edu.cn'},Blob,URLSearchParams,setTimeout(){},
    prompt(_message,initial){assert.equal(initial,'2026-12-28');return selected;},
    alert:message=>alerts.push(message),
    document:{createElement:()=>({click(){}})},URL:{createObjectURL(blob){file=blob;return 'blob:fixture';}},
    fetch:async(path,options)=>{
      requests.push(path);assert.equal(options.credentials,'same-origin');
      return {ok:true,json:async()=>({success:true,data:{events:[{title:'讲座'}]}})};
    }
  };
  await vm.runInNewContext(script,env);
  assert.equal(requests.length,1);
  const url=new URL(requests[0],env.location.origin);
  assert.equal(url.pathname,'/api/event/list');
  assert.equal(url.searchParams.get('startDate'),'2026-12-28 00:00');
  assert.equal(url.searchParams.get('endDate'),'2027-01-03 23:59');
  assert.deepEqual(JSON.parse(await file.text()),{format:'sjtu-calendar-week-1',first:'2026-12-28',rows:[{title:'讲座'}]});
  for(selected of [null,'2027-02-30'])await vm.runInNewContext(script,env);
  assert.equal(requests.length,1);assert.deepEqual(alerts,['请输入有效日期']);
});
