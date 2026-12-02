const {test}=require('node:test');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('Canvas browser authentication stays on its origin and submission uses the session CSRF token',()=>{
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'canvas-session-'));
  const executable=name=>process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name):name;
  try{
    execFileSync(executable('javac'),['-J-Xmx64m','-J-XX:ActiveProcessorCount=2','-d',out,
      path.join(__dirname,'../app/src/main/java/cn/sjtu/canvashelper/CanvasSession.java'),path.join(__dirname,'CanvasSessionTest.java')]);
    execFileSync(executable('java'),['-Xmx24m','-XX:ActiveProcessorCount=2','-cp',out,'cn.sjtu.canvashelper.CanvasSessionTest']);
  }finally{fs.rmSync(out,{recursive:true,force:true});}
});
