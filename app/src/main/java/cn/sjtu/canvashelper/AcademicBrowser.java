package cn.sjtu.canvashelper;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.*;
import android.widget.FrameLayout;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;
import java.util.function.BooleanSupplier;

/** Issue personal academic reads from the school's own authenticated browser origin. */
final class AcademicBrowser {
    private static final String HOME=Academic.SITE+"/xtgl/index_initMenu.html";
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final FrameLayout frame;
    private final Supplier<WebView> visiblePage;
    private final Set<Read> active=new HashSet<>();
    private WebView background;
    private boolean loaded;
    private String script;

    AcademicBrowser(FrameLayout frame,Supplier<WebView> visiblePage) {
        this.frame=frame;
        this.visiblePage=visiblePage;
    }

    private static boolean official(String address) {
        if(address==null)return false;
        Uri uri=Uri.parse(address);
        return "https".equals(uri.getScheme()) && "i.sjtu.edu.cn".equals(uri.getHost())
            && uri.getUserInfo()==null && (uri.getPort()==-1 || uri.getPort()==443);
    }

    JSONObject request(String path,String body) throws Exception {return request(path,body,null);}

    JSONObject request(String path,String body,BooleanSupplier reconnect) throws Exception {
        String name,field;
        String fields="null";
        if(Academic.LESSON.equals(path)){name="课表";field="kbList";}
        else if(Academic.SCORE.equals(path)){name="成绩";field="items";}
        else if(Academic.ROSTER.equals(path)){name="个人选课";field="items";}
        else if(Academic.EXAM.equals(path)){
            name="考试安排";field="items";
            fields=new JSONArray(Arrays.asList(Academic.EXAM_FIELDS)).toString();
        }
        else throw new IOException("教务查询地址无效");
        Read read=new Read(name,path,body,field,fields);
        ui.post(()->{
            try {
                if(read.result.isDone())return;
                android.app.Activity host=(android.app.Activity)frame.getContext();
                if(host.isFinishing() || host.isDestroyed()){read.fail("学校页面已关闭");return;}
                if(reconnect!=null){
                    if(!reconnect.getAsBoolean()){read.fail("账号已切换");return;}
                    // Other foreground queries keep their document and still issue a fresh POST.
                    if(active.isEmpty())close();
                }
                active.add(read);
                if(script==null){
                    Context context=frame.getContext();
                    try(InputStream input=context.getAssets().open("academic-query.js")){script=Canvas.read(input,16384);}
                }
                if(visiblePage!=null)read.start(visiblePage.get());
                else if(background==null)open(reconnect);
                else if(loaded)read.start(background);
            } catch(Exception e){read.fail("读取组件未能启动");}
        });
        try {
            return read.result.get(24,TimeUnit.SECONDS);
        } catch(ExecutionException ex){
            if(ex.getCause() instanceof Exception)throw (Exception)ex.getCause();
            throw new IOException("教务查询组件异常");
        } catch(TimeoutException ex){
            throw new Academic.QueryUnavailable("教务"+name+"查询超时（"+(read.started?"查询接口":"打开教务首页")+"）。");
        } finally {
            read.result.cancel(false);
            ui.post(()->{
                active.remove(read);
                if(active.isEmpty() && !loaded && background!=null)close();
            });
        }
    }

    // All WebView access runs on the main looper; concurrent grades and roster reads share one document.
    private void open(BooleanSupplier reconnect) {
        background=new WebView(frame.getContext());
        WebView page=background;
        page.setAlpha(0);page.setFocusable(false);
        page.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        page.getSettings().setJavaScriptEnabled(true);page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);page.getSettings().setAllowContentAccess(false);
        frame.addView(page,0,new FrameLayout.LayoutParams(1,1));
        page.setWebViewClient(new WebViewClient(){
            boolean connecting=reconnect!=null;
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                if(!req.isForMainFrame())return false;
                if(connecting){
                    if(!reconnect.getAsBoolean()){if(view==background)expired();return true;}
                    String secured="GET".equals(req.getMethod())?AcademicNavigation.securePortalUrl(req.getUrl().toString()):null;
                    if(secured!=null){view.loadUrl(secured);return true;}
                    if(AcademicNavigation.identityProvider(req.getUrl().toString()))return false;
                }
                if(official(req.getUrl().toString()))return false;
                if(view==background)expired();
                return true;
            }
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){
                if(view==background){loaded=false;navigating();}
            }
            @Override public void onPageFinished(WebView view,String url){
                if(view!=background || !url.equals(view.getUrl()))return;
                if(connecting){
                    if(!reconnect.getAsBoolean()){expired();return;}
                    if(AcademicNavigation.waitingForCallback(url))return;
                }
                // On a new SSO exchange the school can land at / or another portal document.
                // The protected POST and owner check confirm the session there.
                String path=Uri.parse(url).getPath();
                if(!official(url) || path==null || path.contains("login_slogin") ||
                        (!connecting && !Uri.parse(HOME).getPath().equals(path))){expired();return;}
                connecting=false;loaded=true;
                for(Read read:new HashSet<>(active))if(!read.started)read.start(view);
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest req,WebResourceError err){
                if(view==background && req.isForMainFrame())unavailable("教务首页网络错误 "+err.getErrorCode());
            }
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest req,WebResourceResponse res){
                if(view==background && req.isForMainFrame()){
                    if(Academic.expired(res.getStatusCode(),null))expired();
                    else unavailable("教务首页 HTTP "+res.getStatusCode());
                }
            }
            @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){
                if(view==background)unavailable("学校页面进程已结束");
                return true;
            }
        });
        page.loadUrl(reconnect==null?HOME:AcademicEntry.ENTRY);
    }

    void navigating(){
        for(Read r:active)if(r.started)r.fail("学校页面正在跳转");
    }

    private void expired(){
        for(Read r:active)r.result.completeExceptionally(new Academic.LoginRequired());
        close();
    }
    private void unavailable(String reason){
        for(Read r:active)r.fail(reason);
        close();
    }
    void close(){
        for(Read r:active)r.fail("学校页面已关闭");
        active.clear();loaded=false;
        WebView old=background;background=null;
        if(old!=null){frame.removeView(old);old.destroy();}
    }

    private final class Read {
        final String name,path,body,field,fields;
        final String slot=JSONObject.quote("__canvasHelper"+UUID.randomUUID().toString());
        final CompletableFuture<JSONObject> result=new CompletableFuture<>();
        volatile boolean started;
        Read(String name,String path,String body,String field,String fields){
            this.name=name;this.path=path;this.body=body;this.field=field;this.fields=fields;
        }
        void fail(String reason){result.completeExceptionally(new Academic.QueryUnavailable("教务"+name+"查询失败（"+reason+"）。"));}
        boolean current(WebView page){
            return !result.isDone() && page!=null && page==(visiblePage==null?background:visiblePage.get()) && official(page.getUrl());
        }
        void start(WebView page){
            if(!current(page)){result.completeExceptionally(new Academic.LoginRequired());return;}
            started=true;
            String args=slot+","+JSONObject.quote(path)+","+JSONObject.quote(body)+","+JSONObject.quote(field)+","+fields;
            page.evaluateJavascript(script+"("+args+")",ok->{
                if("true".equals(ok))poll(page);
                else fail("学校页面尚未就绪");
            });
        }
        void poll(WebView page){
            if(!current(page)){if(!result.isDone())fail("学校页面已切换");return;}
            String get="(()=>{if(location.origin!=="+JSONObject.quote(Academic.SITE)+")return null;const v=window["+slot+"];if(v)delete window["+slot+"];return v||null})()";
            page.evaluateJavascript(get,value->{
                if(result.isDone())return;
                if(value==null || "null".equals(value)){ui.postDelayed(()->poll(page),160);return;}
                try{
                    JSONObject reply=new JSONObject(value);
                    String status=reply.has("status")?"HTTP "+reply.optInt("status")+"，":"";
                    if(reply.has("data")){result.complete(reply.getJSONObject("data"));return;}
                    switch(reply.optString("error")){
                        case "login":
                            String detail=reply.optInt("status")==0?"学校跳转到认证页":"HTTP "+reply.optInt("status")+"，学校要求认证";
                            result.completeExceptionally(new Academic.LoginRequired("教务"+name+"接口要求重新登录（"+detail+"）。"));break;
                        case "http":fail("HTTP "+reply.optInt("status"));break;
                        case "html":fail(status+"返回网页");break;
                        case "json":fail(status+"JSON 格式错误");break;
                        case "schema":fail(status+"缺少 "+field+" 列表");break;
                        case "size":fail("响应超过 8 MB");break;
                        case "timeout":fail("查询接口超时");break;
                        case "network":fail("浏览器无法连接查询接口");break;
                        default:fail("无法识别查询响应");
                    }
                }catch(Exception e){fail("无法解析浏览器响应");}
            });
        }
    }
}
