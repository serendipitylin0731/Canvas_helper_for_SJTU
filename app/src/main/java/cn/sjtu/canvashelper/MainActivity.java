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

public final class MainActivity extends Activity {
    private WebView web;
    private FrameLayout frame;
    private final ExecutorService io=Executors.newFixedThreadPool(4);
    private final Map<Uri,Canvas.Pick> picked=Collections.synchronizedMap(new LinkedHashMap<>());
    private final AtomicBoolean submitting=new AtomicBoolean();
    private String pending="",notice="";
    private volatile boolean ready;
    private int pickerCall=-1, academicCall=-1, notificationCall=-1;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        frame=new FrameLayout(this);web=new WebView(this);frame.addView(web);setContentView(frame);
        Screen.bars(this,frame);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setBlockNetworkLoads(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setAllowUniversalAccessFromFileURLs(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
        });
        web.addJavascriptInterface(new Bridge(),"Device");
        incoming(getIntent());
        web.loadUrl("file:///android_asset/index.html");
        ReminderJob.schedule(this);
    }

    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);setIntent(i);incoming(i);}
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
    private void reply(int call,Object value,Exception error){
        String json=value instanceof String?JSONObject.quote((String)value):String.valueOf(value);
        String msg=error==null?"null":JSONObject.quote(error.getMessage()==null?"操作失败，请重试":error.getMessage());
        runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.reply("+call+","+json+","+msg+")",null);});
    }
    private JSONObject state() throws JSONException{
        var p=Vault.prefs(this);
        return new JSONObject().put("connected",p.contains("secret")).put("user",p.getString("user",""))
            .put("theme",p.getString("theme","system")).put("dark",Screen.dark(this))
            .put("remind",p.getBoolean("remind",false)).put("notifications",getSystemService(NotificationManager.class).areNotificationsEnabled());
    }
    private void showReader(String mode,String name,String address,JSONObject a)throws Exception{
        if(!"https".equals(new URL(address).getProtocol()))throw new IOException("仅支持 HTTPS 地址");
        Intent i=new Intent(this,ReaderActivity.class).putExtra("mode",mode).putExtra("name",name)
            .putExtra("url",address).putExtra("mime",a.optString("mime","application/octet-stream"))
            .putExtra("id",a.optLong("id")).putExtra("course",a.optLong("course"));
        runOnUiThread(()->{if(mode.equals("academic"))startActivityForResult(i,32);else startActivity(i);});
    }
    private static long id(JSONObject a,String key)throws Exception{
        long v=a.getLong(key);if(v<=0)throw new IOException("无效的资源编号");return v;
    }
    public final class Bridge {
        @JavascriptInterface public void invoke(int call,String op,String args){io.execute(()->{
            try{
                JSONObject a=new JSONObject(args); Object result;
                switch(op){
                    case "state": result=state();break;
                    case "ready":runOnUiThread(()->{ready=true;signal();});result=true;break;
                    case "login":{
                        if(Vault.prefs(MainActivity.this).contains("secret"))throw new IOException("请先退出当前账号");
                        String token=a.getString("token").trim();
                        JSONObject profile=new Canvas(token).object("users/self/profile");
                        Vault.save(MainActivity.this,token,profile.getString("id"));result=state();break;
                    }
                    case "logout":{
                        if(submitting.get())throw new IOException("文件正在提交，请稍候");
                        Vault.prefs(MainActivity.this).edit().clear().commit();picked.clear();
                        getSharedPreferences("notified",MODE_PRIVATE).edit().clear().apply();
                        getSystemService(NotificationManager.class).cancelAll();ReminderJob.schedule(MainActivity.this);
                        File[] previews=getCacheDir().listFiles((dir,name)->name.startsWith("preview-") && name.endsWith(".tmp"));
                        if(previews!=null)for(File file:previews)file.delete();
                        runOnUiThread(()->{
                            web.clearCache(true);
                            WebStorage.getInstance().deleteAllData();
                            CookieManager.getInstance().removeAllCookies(ok->{CookieManager.getInstance().flush();reply(call,true,null);});
                        });
                        return;
                    }
                    case "api":{
                        String path=a.getString("path");
                        if(!path.matches("(courses|users/self/(todo|enrollments)|calendar_events|files)([/?].*)?") || path.contains("..") || path.contains("#"))
                            throw new IOException("无效资源");
                        Canvas api=new Canvas(Vault.token(MainActivity.this));
                        result=a.optBoolean("list")?api.list(path):api.object(path);break;
                    }
                    case "theme":{
                        String t=a.getString("value");if(!Arrays.asList("system","dark","light").contains(t))throw new IOException("主题无效");
                        Vault.prefs(MainActivity.this).edit().putString("theme",t).apply();
                        runOnUiThread(()->Screen.bars(MainActivity.this,frame));result=state();break;
                    }
                    case "remind":{
                        boolean on=a.getBoolean("on");
                        if(on && Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                            runOnUiThread(()->{notificationCall=call;requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},52);});return;
                        }
                        setRemind(on);result=state();break;
                    }
                    case "file":{
                        Canvas api=new Canvas(Vault.token(MainActivity.this));
                        JSONObject f=api.object("files/"+id(a,"id"));
                        if(f.optBoolean("locked_for_user"))throw new IOException("此文件当前已锁定");
                        a.put("mime",f.optString("content-type","application/octet-stream"));
                        showReader("file",f.getString("display_name"),f.getString("url"),a);result=true;break;
                    }
                    case "web":showReader("web",a.optString("name","Canvas"),a.getString("url"),new JSONObject());result=true;break;
                    case "videoTool":{
                        long c=id(a,"course"),t=id(a,"tool");
                        String url=new Canvas(Vault.token(MainActivity.this)).object("courses/"+c+"/external_tools/sessionless_launch?id="+t+"&launch_type=course_navigation").getString("url");
                        showReader("web",a.optString("name","课堂视频"),url,new JSONObject());result=true;break;
                    }
                    case "academicLogin":academicCall=call;showReader("academic","教学信息服务网",Academic.LOGIN,new JSONObject());return;
                    case "scores":result=Academic.grades();break;
                    case "lessons":result=Academic.lessons(a.getInt("year"),a.getInt("part"));break;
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
                            result=new Canvas(Vault.token(MainActivity.this)).submit(id(a,"course"),id(a,"assignment"),items,getContentResolver());
                            for(Canvas.Pick p:items)picked.remove(p.uri);
                        }finally{submitting.set(false);}break;
                    }
                    default:throw new IOException("未知操作");
                }
                reply(call,result,null);
            }catch(Exception e){reply(call,null,e);}
        });}
    }
    private void setRemind(boolean on){Vault.prefs(this).edit().putBoolean("remind",on).apply();ReminderJob.schedule(this);}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(request,permissions,grants);
        if(request==52){setRemind(grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED);
            try{reply(notificationCall,state(),null);}catch(Exception e){reply(notificationCall,null,e);}}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==31){if(result==RESULT_OK && data!=null)collect(data);
            try{reply(pickerCall,files(),null);}catch(Exception e){reply(pickerCall,null,e);}}
        if(request==32)reply(academicCall,result==RESULT_OK,null);
    }
    @Override public void onConfigurationChanged(Configuration config){
        super.onConfigurationChanged(config);Screen.bars(this,frame);
        if(ready)web.evaluateJavascript("window.systemTheme("+Screen.dark(this)+")",null);
    }
    @Override public void onBackPressed(){web.evaluateJavascript("window.back && window.back()",r->{if(!"true".equals(r))finish();});}
    @Override protected void onDestroy(){ready=false;web.removeJavascriptInterface("Device");web.destroy();io.shutdown();super.onDestroy();}
}
