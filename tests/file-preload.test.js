const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const Model=require('../app/src/main/assets/model.js');
const source=fs.readFileSync(path.join(__dirname,'../app/src/main/assets/app.js'),'utf8');
function client(request){
  const ctx=vm.createContext({Model,request,window:{},Device:{invoke(){}},setInterval(){},
    document:{querySelector(){},addEventListener(){},documentElement:{classList:{toggle(){}}}}});
  vm.runInContext(source,ctx);
  vm.runInContext("state={connected:true,user:'first'};call=request",ctx);
  return code=>vm.runInContext(code,ctx);
}

test('prefetch shares pending listings, keeps only file metadata and allows a foreground course to jump ahead',async()=>{
  const calls=[];let release;
  const gate=new Promise(r=>release=r);
  const run=client(async(op,{path,list})=>{
    assert.equal(op,'api');assert.equal(list,true);calls.push(path);
    if(path==='courses/1/files')await gate;
    if(path.endsWith('/folders'))return [{id:10,parent_folder_id:null}];
    return [{id:13,folder_id:10,display_name:'课堂.mp4',url:'private ticket'},
      {id:14,folder_id:10,display_name:'隐藏.txt',hidden_for_user:true}];
  });
  const pending=run('preloadCourseDirectories([{id:1},{id:2},{id:3}])');
  const current=run('courseFileNames(1,cache)');
  await run('warmDirectory(3,cache)');
  assert.deepEqual(calls,['courses/1/folders','courses/1/files','courses/3/folders','courses/3/files']);
  release();await pending;
  const index=await current;
  assert.deepEqual(Array.from(index.byFolder.get('10'),f=>f.id),[13]);
  assert.equal(index.videos[0].url,undefined);
  assert.deepEqual(calls.slice(4),['courses/2/folders','courses/2/files']);
});

test('changing account stops old queued work and isolates an already-running response',async()=>{
  let release;const gate=new Promise(r=>release=r),paths=[];
  const run=client(async(op,{path})=>{paths.push(path);await gate;return [];});
  const old=run('preloadCourseDirectories([{id:1},{id:2}])');
  run("apply({connected:true,user:'second'})");
  release();await old;
  assert.deepEqual(paths,['courses/1/folders','courses/1/files']);
  assert.equal(run('cache.size'),0);
  await run('preloadCourseDirectories([{id:2}])');
  assert.deepEqual(paths.slice(2),['courses/2/folders','courses/2/files']);
});

test('folder-only access preloads visible directories and skips locked, hidden and empty ones',async()=>{
  const paths=[];
  const run=client(async(op,{path})=>{
    paths.push(path);
    if(path==='courses/1/files')throw Error('HTTP 403');
    if(path==='courses/1/folders')return [{id:1,parent_folder_id:null,files_count:0},
      {id:2,parent_folder_id:1,hidden_for_user:true},{id:4,parent_folder_id:2},
      {id:5,parent_folder_id:1,locked_for_user:true},{id:3,parent_folder_id:1,files_count:2}];
    return [{id:11,display_name:'例题'}];
  });
  await run('preloadCourseDirectories([{id:1}])');
  await run('warmDirectory(1,cache)');
  assert.deepEqual(paths,['courses/1/folders','courses/1/files','folders/3/files']);
});

test('file indices sort by the displayed name within each folder and across video files',async()=>{
  const files=[
    {id:1,folder_id:20,display_name:'第10讲.mp4',filename:'a.mp4'},
    {id:2,folder_id:20,filename:'第2讲.mp4'},
    {id:3,folder_id:21,display_name:'第1讲.mp4'},
    {id:4,folder_id:20,display_name:'第11讲.pdf'}];
  const run=client(async()=>files);
  const index=await run('courseFileNames(1,cache)');
  assert.deepEqual(Array.from(index.byFolder.get('20'),f=>f.id),[2,1,4]);
  assert.deepEqual(Array.from(index.videos,f=>f.id),[3,2,1]);
});

test('assignment index shares an in-flight summary and discards assignment and submission bodies',async()=>{
  const calls=[];const run=client(async(op,{path})=>{calls.push(path);return [{assignments:[{id:4,name:'作业',description:'body',submission:{score:0,body:'private'}}]}];});
  const [a,b]=await Promise.all([run('assignmentIndex(1,cache)'),run('assignmentIndex(1,cache)')]);
  assert.equal(a,b);assert.equal(calls.length,1);assert.match(calls[0],/exclude_response_fields\[\]=description/);
  assert.equal(a[0].description,undefined);assert.equal(a[0].submission.body,undefined);assert.equal(a[0].submission.score,0);
});
