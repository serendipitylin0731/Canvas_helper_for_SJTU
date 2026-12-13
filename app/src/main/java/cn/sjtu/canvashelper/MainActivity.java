package cn.sjtu.canvashelper;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.net.URL;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

public final class MainActivity extends Activity {
    private volatile WebView web;
    private final Map<Long,Recordings> recordings=new ConcurrentHashMap<>();
    private FrameLayout frame;
    private final ExecutorService io=Executors.newFixedThreadPool(4);
    private final Map<Uri,Canvas.Pick> picked=Collections.synchronizedMap(new LinkedHashMap<>());
    private final AtomicBoolean submitting=new AtomicBoolean();
    private String pending="",notice="";
    private volatile boolean ready;
    private volatile boolean verified;
    private CanvasSignIn signIn;
    private Academic academic;
    private AcademicBrowser academicBrowser;
    private CampusCalendarSession campusSession;
    private volatile boolean signingOut;
    private boolean visible;
    private AppUpdate availableUpdate;
    private boolean checkingUpdate;
    private AlertDialog updateDialog;
    private final Object accountLock=new Object();
    private final AtomicInteger academicEpoch=new AtomicInteger();
    private String manualAcademicOwner="";
    private int calendarCall=-1;
    private String calendarOwner="",calendarStart="";
    private int pickerCall=-1, notificationCall=-1;
    private volatile int academicCall=-1;

    @Override public void onCreate(Bundle saved) {
        Screen.theme(this);
        super.onCreate(saved);
        frame=new FrameLayout(this);
        academicBrowser=new AcademicBrowser(frame,null);
        academic=new Academic(this,academicBrowser);
        campusSession=new CampusCalendarSession(frame);
        setContentView(frame);
        if(Vault.prefs(this).contains("secret"))Vault.prefs(this).edit().remove("secret").remove("iv").apply();
        initWeb();
        incoming(getIntent());
        ReminderJob.schedule(this);
        checkForUpdate();
    }
    private void initWeb(){
        verified=false;campusSession.cancel();academicBrowser.close();
        if(signIn!=null){signIn.close();signIn=null;}
        web=new WebView(this);
        PhotoPicker.install(this,web);
        web.setBackgroundColor(Screen.bg(this));
        frame.addView(web);
        Screen.bars(this,frame);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setBlockNetworkLoads(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setAllowUniversalAccessFromFileURLs(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
            @Override public boolean onRenderProcessGone(WebView w,RenderProcessGoneDetail detail){
                ready=false;
                pickerCall=academicCall=notificationCall=-1;
                web=null;
                frame.removeView(w);
                w.destroy();
                if(!isFinishing())frame.post(()->{if(!isDestroyed())initWeb();});
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(),"Device");
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override protected void onNewIntent(Intent i){
        super.onNewIntent(i);setIntent(i);incoming(i);
        if(Intent.ACTION_MAIN.equals(i.getAction()) && i.hasCategory(Intent.CATEGORY_LAUNCHER))checkForUpdate();
    }

    private void checkForUpdate(){
        if(checkingUpdate || availableUpdate!=null || updateDialog!=null)return;
        checkingUpdate=true;
        io.execute(()->{
            AppUpdate update=null;
            try{update=AppUpdate.latest(getPackageManager().getPackageInfo(getPackageName(),0).versionName);}
            catch(Exception unavailable){/* The app starts normally when the release server is unavailable. */}
            AppUpdate result=update;
            runOnUiThread(()->{
                checkingUpdate=false;
                if(isFinishing() || isDestroyed())return;
                availableUpdate=result;
                offerUpdate();
            });
        });
    }

    private void offerUpdate(){
        if(!visible || availableUpdate==null || isFinishing() || isDestroyed())return;
        AppUpdate update=availableUpdate;
        availableUpdate=null;
        updateDialog=new AlertDialog.Builder(this)
            .setTitle("发现新版本 "+update.version)
            .setMessage("下载新版 Canvas Helper 安装包？")
            .setNegativeButton("稍后",null)
            .setPositiveButton("下载更新",(dialog,button)->{
                try{Toast.makeText(this,update.download(this),Toast.LENGTH_LONG).show();}
                catch(RuntimeException unavailable){Toast.makeText(this,"无法启动更新下载，请稍后重试",Toast.LENGTH_LONG).show();}
            })
            .create();
        updateDialog.setOnDismissListener(dialog->updateDialog=null);
        updateDialog.show();
    }
    private void incoming(Intent i) {
        String action=i.getAction();
        if(Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)){
            collect(i);
            pending="share";
        } else if("cn.sjtu.canvashelper.ASSIGNMENT".equals(action)){
            long c=i.getLongExtra("course",0),a=i.getLongExtra("assignment",0);
            if(c>0 && a>0)pending="assignment/"+c+"/"+a;
        }
        if(ready)signal();
    }
    private void collect(Intent data) {
        LinkedHashSet<Uri> uris=new LinkedHashSet<>();
        if(data.getClipData()!=null)for(int i=0;i<data.getClipData().getItemCount();i++)uris.add(data.getClipData().getItemAt(i).getUri());
        if(Intent.ACTION_SEND_MULTIPLE.equals(data.getAction())){
            ArrayList<Uri> list=data.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if(list!=null)uris.addAll(list);
        }else if(data.getParcelableExtra(Intent.EXTRA_STREAM) instanceof Uri)uris.add(data.getParcelableExtra(Intent.EXTRA_STREAM));
        if(data.getData()!=null)uris.add(data.getData());
        for(Uri uri:uris){
            if(uri==null || !"content".equals(uri.getScheme()))continue;
            String name=uri.getLastPathSegment();long size=-1;
            try(Cursor cursor=getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
                if(cursor!=null && cursor.moveToFirst()){
                    if(!cursor.isNull(0))name=cursor.getString(0);
                    if(!cursor.isNull(1))size=cursor.getLong(1);
                }
                if(name==null || name.isEmpty())name="附件";
                String mime=getContentResolver().getType(uri);
                picked.put(uri,new Canvas.Pick(uri,name,mime==null?"application/octet-stream":mime,size));
            }catch(RuntimeException e){notice="来源应用未授予文件读取权限，可先保存到文件库再选择";}
        }
        if(picked.isEmpty() && notice.isEmpty())notice="没有收到可读取的文件，请使用系统文件选择器";
    }
    private JSONArray files() throws JSONException{
        JSONArray a=new JSONArray();
        synchronized(picked){for(Canvas.Pick p:picked.values())a.put(new JSONObject().put("name",p.name).put("size",p.size).put("key",p.uri.toString()));}
        return a;
    }
    private void signal(){
        if(!pending.isEmpty() || !notice.isEmpty()){
            String event=pending,msg=notice;pending="";notice="";
            web.evaluateJavascript("window.incoming("+JSONObject.quote(event)+","+JSONObject.quote(msg)+")",null);
        }
    }
    private void replyTo(WebView owner,int call,Object value,Exception error){
        if(call<0 || owner==null)return;
        String json=value instanceof String?JSONObject.quote((String)value):String.valueOf(value);
        String msg=error==null?"null":JSONObject.quote(error.getMessage()==null?"操作失败，请重试":error.getMessage());
        runOnUiThread(()->{if(!isDestroyed() && owner==web)owner.evaluateJavascript("window.reply("+call+","+json+","+msg+")",null);});
    }
    private void reply(int call,Object value,Exception error){replyTo(web,call,value,error);}
    private JSONObject state() throws JSONException{
        var p=Vault.prefs(this);
        boolean saved="sso".equals(p.getString("canvasMode",""));
        return new JSONObject().put("supportsSSO",true).put("platform","android").put("signedOut",p.getBoolean("signedOut",false))
            .put("connected",verified && saved).put("hasSaved",saved)
            .put("user",p.getString("user",""))
            .put("theme",p.getString("theme","system")).put("dark",Screen.dark(this))
            .put("remind",p.getBoolean("remind",false)).put("notifications",getSystemService(NotificationManager.class).areNotificationsEnabled())
            .put("exactReminders",DeadlineReminders.exact(this));
    }
    private void schoolSignIn(WebView owner, int call, boolean interactive) {
        if(owner!=web || isDestroyed())return;
        if(!interactive && Vault.prefs(this).getBoolean("signedOut",false)){
            try{replyTo(owner,call,state(),null);}catch(Exception e){replyTo(owner,call,null,e);}return;
        }
        if(signIn!=null || signingOut){replyTo(owner,call,null,new IOException("学校登录正在进行，请稍候"));return;}
        int epoch=academicEpoch.get();
        signIn=new CanvasSignIn(this,frame,io,interactive,profile->{
            signIn=null;
            try {
                if(owner!=web || isDestroyed() || signingOut || epoch!=academicEpoch.get()) {
                    replyTo(owner,call,null,new IOException("账号已更改，请重试"));return;
                }
                synchronized(accountLock) {
                    verified=false;
                    if(profile!=null){
                        String id=profile.getString("id");
                        var prefs=Vault.prefs(this);
                        String old=prefs.getString("user","");
                        if(!old.isEmpty() && !old.equals(id))
                            throw new IOException("学校当前登录的账号与本机不同，请先退出并清除原账号");
                        String login=profile.optString("login_id","");
                        String sis=profile.optString("sis_user_id","");
                        String student=sis.matches("[0-9]{8,18}")?sis:login.matches("[0-9]{8,18}")?login:"";
                        boolean fresh=!"sso".equals(prefs.getString("canvasMode","")) || prefs.getBoolean("academicNeedsSSO",false);
                        if(!prefs.edit().putBoolean("academicNeedsSSO",fresh).putString("user",id).putString("canvasMode","sso")
                            .putString("canvasStudent",student.isEmpty()?prefs.getString("canvasStudent",""):student).remove("secret").remove("iv")
                            .remove("academicNeedsLink").remove("signedOut").commit()) throw new IOException("未能保存登录状态");
                        verified=true;
                        CookieManager.getInstance().flush();
                        ReminderJob.schedule(this);
                    }
                }
                replyTo(owner,call,state(),null);
            } catch(Exception failure){replyTo(owner,call,null,failure);}
        });
        signIn.start();
    }
    private void showReader(String mode,String name,String address,JSONObject a)throws Exception{
        if(!"https".equals(new URL(address).getProtocol()))throw new IOException("仅支持 HTTPS 地址");
        Intent i=new Intent(this,ReaderActivity.class).putExtra("mode",mode).putExtra("name",name)
            .putExtra("url",address).putExtra("mime",a.optString("mime","application/octet-stream"))
            .putExtra("id",a.optLong("id")).putExtra("course",a.optLong("course"))
            .putExtra("courseName",a.optString("courseName"));
        runOnUiThread(()->startActivity(i));
    }
    private static long id(JSONObject a,String key)throws Exception{
        long v=a.getLong(key);if(v<=0)throw new IOException("无效的资源编号");return v;
    }
    public final class Bridge {
        private final WebView owner=web;
        private volatile int startupRequest=-1, startupEpoch=-1;
        private void reply(int call,Object value,Exception error){replyTo(owner,call,value,error);}
        @JavascriptInterface public void invoke(int call,String op,String args){io.execute(()->{
            try{
                JSONObject a=new JSONObject(args); Object result;
                switch(op){
                    case "state": result=state();break;
                    case "campusShortcut":{
                        String action=a.getString("action");
                        if(!"unicode".equals(action) && !"scan".equals(action))throw new IOException("未知的校园功能");
                        final String pkg="edu.sjtu.infoplus.taskcenter";
                        Intent link=new Intent(Intent.ACTION_VIEW,Uri.parse("taskcenter://edu.sjtu.push/"+action)).setPackage(pkg);
                        try{startActivity(link);result=true;}
                        catch(ActivityNotFoundException | SecurityException unavailable){
                            Intent launcher=getPackageManager().getLaunchIntentForPackage(pkg);
                            if(launcher==null)throw new IOException("请先安装交我办");
                            startActivity(launcher);result=false;
                        }
                        break;
                    }
                    case "campusConnect":{
                        String start=a.getString("start");
                        runOnUiThread(()->{
                            if(calendarCall!=-1||owner!=web||!verified){reply(call,null,new IOException("请先完成当前学校登录"));return;}
                            calendarCall=call;calendarOwner=Vault.prefs(MainActivity.this).getString("user","");calendarStart=start;
                            startActivityForResult(new Intent(MainActivity.this,CampusCalendarActivity.class),34);
                        });return;
                    }
                    case "campusEvents":{
                        String start=a.getString("start");
                        var prefs=Vault.prefs(MainActivity.this);
                        String student=prefs.getString("user","");
                        int epoch=academicEpoch.get();
                        java.util.function.BooleanSupplier active=()->verified&&!signingOut&&owner==web&&!isDestroyed()
                            &&epoch==academicEpoch.get()&&!student.isEmpty()&&student.equals(prefs.getString("user",""));
                        if(!active.getAsBoolean())throw new IOException("请先登录当前学生账号");
                        boolean bound=student.equals(prefs.getString("calendarOwner",""));
                        if(bound){
                            try{
                                result=CampusCalendar.events(start);
                                if(!active.getAsBoolean())throw new IOException("学校账号已切换");
                                break;
                            }catch(CampusCalendar.LoginRequired expired){ /* Resume the calendar through its own SSO entry. */ }
                        }
                        if(!"sso".equals(prefs.getString("canvasMode","")))throw new CampusCalendar.LoginRequired();
                        runOnUiThread(()->{
                            if(!active.getAsBoolean()){reply(call,null,new IOException("学校账号已切换"));return;}
                            campusSession.resume().whenCompleteAsync((unused,error)->{
                                try{
                                    if(error!=null)throw new CampusCalendar.LoginRequired();
                                    if(!active.getAsBoolean())throw new IOException("学校账号已切换");
                                    JSONArray rows=CampusCalendar.events(start);
                                    synchronized(accountLock){
                                        if(!active.getAsBoolean())throw new IOException("学校账号已切换");
                                        prefs.edit().putString("calendarOwner",student).apply();
                                    }
                                    reply(call,rows,null);
                                }catch(Exception failure){reply(call,null,failure);}
                            },io);
                        });
                        return;
                    }
                    case "aiConfig": result=AiClient.config(MainActivity.this);break;
                    case "aiConfigure": result=AiClient.configure(MainActivity.this,a);break;
                    case "aiChat": result=AiClient.chat(MainActivity.this,a, chunk->AiClient.progress(owner,a,chunk));break;
                    case "aiSnapshot":
                    case "aiPasteImage":{
                        runOnUiThread(()->{
                            if(!verified || owner!=web || !visible || signIn!=null || signingOut || !owner.hasWindowFocus()){
                                reply(call,null,new IOException("请先返回课程页面"));return;
                            }
                            CourseAssistant.Reply callback=new CourseAssistant.Reply(){
                                public void ok(JSONObject value){reply(call,value,null);}
                                public void fail(String message){reply(call,null,new IOException(message));}
                            };
                            try {
                                if("aiPasteImage".equals(op))PageCapture.clipboard(MainActivity.this,callback);
                                else PageCapture.image(MainActivity.this,owner,"页面选区","","qwen",callback);
                            } catch(RuntimeException e){callback.fail("无法读取图片");}
                        });
                        return;
                    }
                    case "resumeSSO":
                    case "loginSSO": runOnUiThread(()->schoolSignIn(owner,call,"loginSSO".equals(op)));return;
                    case "ready":runOnUiThread(()->{if(owner==web){ready=true;signal();pageVisibility();}});result=true;break;
                    case "logout":{
                        if(submitting.get())throw new IOException("文件正在提交，请稍候");
                        synchronized(accountLock){
                            signingOut=true;academicEpoch.incrementAndGet();verified=false;Canvas.forgetSession();
                            Vault.prefs(MainActivity.this).edit().clear().putBoolean("signedOut",true).commit();
                        }
                        picked.clear();recordings.clear();
                        getSharedPreferences("notified",MODE_PRIVATE).edit().clear().apply();
                        getSystemService(NotificationManager.class).cancelAll();ReminderJob.schedule(MainActivity.this);
                        File[] previews=getCacheDir().listFiles((dir,name)->name.startsWith("preview-") && name.endsWith(".tmp"));
                        if(previews!=null)for(File file:previews)file.delete();
                        runOnUiThread(()->{
                            if(signIn!=null){signIn.close();signIn=null;}
                            campusSession.cancel();academicBrowser.close();web.clearCache(true);
                            WebStorage.getInstance().deleteAllData();
                            CookieManager.getInstance().removeAllCookies(ok->{CookieManager.getInstance().flush();signingOut=false;reply(call,true,null);});
                        });
                        return;
                    }
                    case "api":{
                        String path=a.getString("path");
                        if(!(path.matches("(courses|users/self/(todo|enrollments)|calendar_events|files)([/?].*)?")
                                || path.matches("folders/[0-9]+/files")) || path.contains("..") || path.contains("#"))
                            throw new IOException("无效资源");
                        Canvas api=Canvas.account(MainActivity.this);
                        result=a.optBoolean("list")?api.list(path):api.object(path);break;
                    }
                    case "theme":{
                        String t=a.getString("value");if(!Arrays.asList("system","dark","light").contains(t))throw new IOException("主题无效");
                        Vault.prefs(MainActivity.this).edit().putString("theme",t).apply();
                        runOnUiThread(MainActivity.this::refreshTheme);result=state();break;
                    }
                    case "remind":{
                        boolean on=a.getBoolean("on");
                        if(on && Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                            runOnUiThread(()->{notificationCall=call;requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},52);});return;
                        }
                        setRemind(on);result=state();break;
                    }
                    case "reminderAlarmStatus":result=DeadlineReminders.exact(MainActivity.this);break;
                    case "reminderAlarmSettings":{
                        if(Build.VERSION.SDK_INT>=31 && !DeadlineReminders.exact(MainActivity.this)){
                            Intent settings=new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.fromParts("package",getPackageName(),null));
                            runOnUiThread(()->{
                                try{startActivity(settings);reply(call,true,null);}
                                catch(ActivityNotFoundException unavailable){reply(call,null,new IOException("请在系统的「闹钟和提醒」设置中允许准时提醒"));}
                            });
                            return;
                        }
                        result=true;break;
                    }
                    case "file":{
                        Canvas api=Canvas.account(MainActivity.this);
                        JSONObject f=api.object("files/"+id(a,"id"));
                        if(f.optBoolean("locked_for_user"))throw new IOException("此文件当前已锁定");
                        a.put("mime",f.optString("content-type","application/octet-stream"));
                        showReader("file",f.getString("display_name"),f.getString("url"),a);result=true;break;
                    }
                    case "web":showReader("web",a.optString("name","Canvas"),a.getString("url"),a);result=true;break;
                    case "recordings":{
                        long c=id(a,"course");
                        Recordings session=new Recordings(Canvas.account(MainActivity.this),c,id(a,"tool"));
                        result=session.list();
                        recordings.put(c,session);
                        break;
                    }
                    case "playRecording":{
                        long c=id(a,"course");
                        JSONObject media=recordingMedia(c,id(a,"tool"),id(a,"recording"));
                        Intent player=new Intent(MainActivity.this,RecordingPlayerActivity.class)
                            .putExtra("media",media.toString()).putExtra("title",a.optString("title","课堂录播"))
                            .putExtra("course",c).putExtra("courseName",a.optString("courseName"));
                        runOnUiThread(()->startActivity(player));
                        result=true;
                        break;
                    }
                    case "academicLogin":{
                        String kind=a.optString("kind","schedule");
                        runOnUiThread(()->{
                            if(owner!=web || isDestroyed())return;
                            if(academicCall!=-1){reply(call,null,new IOException("教务登录已打开"));return;}
                            academicEpoch.incrementAndGet();academicBrowser.close();
                            manualAcademicOwner=Vault.prefs(MainActivity.this).getString("user","");
                            academicCall=call;
                            startActivityForResult(new Intent(MainActivity.this,AcademicLoginActivity.class).putExtra("kind",kind),32);
                        });
                        return;
                    }
                    case "resumeAcademic":{
                        var prefs=Vault.prefs(MainActivity.this);
                        String scope=prefs.getString("user","");
                        // A manual sign-in or a changed Canvas identity cancels both startup rounds.
                        boolean retry=a.optInt("round",1)==2;
                        int request=a.optInt("attempt",0);
                        int epoch=academicEpoch.get();
                        if(!retry){startupRequest=request;startupEpoch=epoch;}
                        java.util.function.BooleanSupplier current=()->verified && !signingOut && owner==web
                            && !isDestroyed() && academicCall==-1 && request==startupRequest && epoch==startupEpoch
                            && epoch==academicEpoch.get() && !scope.isEmpty() && scope.equals(prefs.getString("user",""));
                        result=new JSONObject().put("retryable",false);
                        if(current.getAsBoolean() && !prefs.getBoolean("academicNeedsLink",false)){
                            result=null;
                            try{
                                JSONObject data=academic.resume(current,
                                    prefs.getBoolean("academicNeedsSSO",false),prefs.getString("canvasStudent",""),retry);
                                synchronized(accountLock){
                                    if(data!=null && current.getAsBoolean()){
                                        String matched=data.optString("_schoolStudent","");
                                        data.remove("_schoolStudent");
                                        var update=prefs.edit().remove("academicNeedsSSO");
                                        if("sso".equals(prefs.getString("canvasMode","")) && !matched.isEmpty())
                                            update.putString("canvasStudent",matched);
                                        update.apply();result=data;
                                    }
                                }
                            }catch(AcademicIdentity.Mismatch differentStudent){
                                result=new JSONObject().put("retryable",false);
                            }catch(Exception unavailable){ /* A transient failure can be retried in the background. */ }
                        }
                        break;
                    }
                    case "academicSession":{
                        var p=Vault.prefs(MainActivity.this);
                        result=!p.getBoolean("academicNeedsLink",false) && !p.getBoolean("academicNeedsSSO",false)
                            && academic.hasSession(a.optString("kind","schedule"),p.getString("canvasStudent",""));break;
                    }
                    case "scores":
                    case "academicCourses":
                    case "exams":
                    case "lessons":{
                        var p=Vault.prefs(MainActivity.this);
                        if (p.getBoolean("academicNeedsLink",false) || p.getBoolean("academicNeedsSSO",false))
                            throw new IOException("请先连接当前账号的教务会话");
                        String student=p.getString("canvasStudent","");
                        if(op.equals("scores"))result=academic.grades(student);
                        else if(op.equals("academicCourses"))result=academic.courses(student);
                        else if(op.equals("exams"))result=academic.exams(a.getInt("year"),a.getInt("part"),student);
                        else result=academic.lessons(a.getInt("year"),a.getInt("part"),student);
                        break;
                    }
                    case "files":result=files();break;
                    case "removeFile":picked.remove(Uri.parse(a.getString("key")));result=files();break;
                    case "pick":{
                        runOnUiThread(()->{pickerCall=call;Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
                            startActivityForResult(pick,31);});return;
                    }
                    case "submit":{
                        if(!submitting.compareAndSet(false,true))throw new IOException("作业正在提交");
                        try{
                            List<Canvas.Pick> items;
                            synchronized(picked){items=new ArrayList<>(picked.values());}
                            if(items.isEmpty())throw new IOException("请先选择文件");
                            long course=id(a,"course"),assignment=id(a,"assignment");
                            result=Canvas.account(MainActivity.this).submit(course,assignment,items,getContentResolver());
                            DeadlineReminders.submitted(MainActivity.this,course,assignment);
                            for(Canvas.Pick p:items)picked.remove(p.uri);
                        }finally{submitting.set(false);}break;
                    }
                    default:throw new IOException("未知操作");
                }
                reply(call,result,null);
            }catch(Exception e){reply(call,null,e);}
        });}
    }
    private JSONObject recordingMedia(long course,long tool,long recording) throws Exception {
        Canvas canvas=Canvas.account(this);
        Recordings session=recordings.get(course);
        if(session!=null && session.fresh(canvas,tool)){
            try{return session.tracks(recording);}
            catch(Recordings.AuthorizationExpired expired){recordings.remove(course,session);}
        }
        session=new Recordings(canvas,course,tool);
        session.list();
        JSONObject media=session.tracks(recording);
        recordings.put(course,session);
        return media;
    }
    private void setRemind(boolean on){Vault.prefs(this).edit().putBoolean("remind",on).apply();ReminderJob.schedule(this);}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(request,permissions,grants);
        if(request==52){setRemind(grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED);
            try{reply(notificationCall,state(),null);}catch(Exception e){reply(notificationCall,null,e);}}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==34&&calendarCall!=-1){
            final int token=calendarCall;calendarCall=-1;final String start=calendarStart,user=calendarOwner;final WebView target=web;
            if(result!=RESULT_OK){replyTo(target,token,null,new IOException("已取消日程连接"));return;}
            io.execute(()->{try{
                JSONArray rows=CampusCalendar.events(start);
                synchronized(accountLock){
                    if(!verified||!user.equals(Vault.prefs(this).getString("user","")))throw new IOException("学校账号已切换");
                    Vault.prefs(this).edit().putString("calendarOwner",user).apply();
                }
                replyTo(target,token,rows,null);
            }catch(Exception error){replyTo(target,token,null,error);}});return;
        }
        if(request==31){if(result==RESULT_OK && data!=null)collect(data);
            try{reply(pickerCall,files(),null);}catch(Exception e){reply(pickerCall,null,e);}}
        if(request==32){
            int call=academicCall;academicCall=-1;
            var prefs=Vault.prefs(this);
            boolean ok=result==RESULT_OK && manualAcademicOwner.equals(prefs.getString("user",""));
            if(ok && call!=-1)prefs.edit().remove("academicNeedsLink").remove("academicNeedsSSO").apply();
            if(call!=-1)reply(call,ok,null);
        }
    }
    private void refreshTheme(){
        Screen.theme(this);
        Screen.bars(this,frame);
        if(web!=null)web.setBackgroundColor(Screen.bg(this));
    }
    @Override public void onConfigurationChanged(Configuration config){
        super.onConfigurationChanged(config);refreshTheme();
        if(ready)web.evaluateJavascript("window.systemTheme("+Screen.dark(this)+")",null);
    }
    private void pageVisibility(){if(ready && web!=null)web.evaluateJavascript("window.appVisibility && window.appVisibility("+visible+")",null);}
    @Override protected void onResume(){super.onResume();visible=true;DeadlineReminders.rearm(this);pageVisibility();offerUpdate();}
    @Override protected void onPause(){visible=false;pageVisibility();super.onPause();}
    @Override public void onBackPressed(){if(signIn!=null && signIn.back())return;if(web==null){finish();return;}web.evaluateJavascript("window.back && window.back()",r->{if(!"true".equals(r))finish();});}
    @Override protected void onDestroy(){ready=false;academicBrowser.close();campusSession.cancel();if(signIn!=null){signIn.close();signIn=null;}if(web!=null){web.removeJavascriptInterface("Device");web.destroy();web=null;}io.shutdown();super.onDestroy();}
}
