package cn.sjtu.canvashelper;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** jAccount owns the form and any handoff to My SJTU. Only a successful protected query completes login. */
public final class AcademicLoginActivity extends Activity {
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private final Handler handler=new Handler(android.os.Looper.getMainLooper());
    private WebView browser;
    private FrameLayout content;
    private TextView message;
    private ProgressBar progress;
    private boolean checking, verifyAgain, handedOff, pageFailed, retriedEntry;
    private int generation;
    private String kind;
    private final Runnable slow=()->message.setText("学校网页响应较慢，可点「重试」重新进入登录。");

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);setResult(RESULT_CANCELED);
        kind=getIntent().getStringExtra("kind");
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        LinearLayout buttons=new LinearLayout(this);
        add(buttons,"‹ 返回",this::finish);add(buttons,"重试",()->{retriedEntry=false;restart();});add(buttons,"检查登录",()->verify(true));
        root.addView(buttons);message=Screen.label(this,"",14);int pad=Screen.dp(this,12);
        message.setPadding(pad,0,pad,pad);root.addView(message);
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);root.addView(progress);
        content=new FrameLayout(this);root.addView(content,new LinearLayout.LayoutParams(-1,0,1));setContentView(root);
        Screen.bars(this,root);restart();
    }
    private void add(LinearLayout parent,String label,Runnable action){
        Button b=Screen.button(this,label);b.setOnClickListener(v->action.run());parent.addView(b);
    }
    private void dispose(){
        generation++;checking=false;verifyAgain=false;handler.removeCallbacks(slow);
        if(browser==null)return;
        content.removeView(browser);browser.destroy();browser=null;
    }
    private void restart(){
        dispose();pageFailed=false;message.setText("正在连接交大教学信息服务网…");progress.setVisibility(View.VISIBLE);
        browser=new WebView(this);content.addView(browser);
        WebSettings s=browser.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUseWideViewPort(true);s.setLoadWithOverviewMode(true);
        CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(browser,true);
        browser.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView v,int percent){if(v==browser)progress.setProgress(percent);}
        });
        browser.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){
                Uri u=request.getUrl();
                if("https".equals(u.getScheme()))return false;
                if(isAppHandoff(v.getUrl(),u)){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u).addCategory(Intent.CATEGORY_BROWSABLE));
                        handedOff=true;message.setText("请在交我办确认登录，然后返回这里。");}
                    catch(ActivityNotFoundException e){message.setText("未找到交我办，请在学校网页中选择账号密码或短信登录。");}
                }
                return true;
            }
            @Override public void onPageStarted(WebView v,String url,Bitmap icon){
                if(v!=browser)return;progress.setVisibility(View.VISIBLE);handler.removeCallbacks(slow);handler.postDelayed(slow,18000);
            }
            @Override public void onPageFinished(WebView v,String url){
                if(v!=browser || pageFailed)return;
                handler.removeCallbacks(slow);progress.setVisibility(View.GONE);
                Uri u=Uri.parse(url);
                if("i.sjtu.edu.cn".equals(u.getHost()) && u.getPath()!=null && !u.getPath().contains("login"))
                    verify(false);
                else if("jaccount.sjtu.edu.cn".equals(u.getHost()))message.setText("请在学校页面完成 jAccount 登录。");
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(v!=browser || !req.isForMainFrame())return;
                failed("连接失败，请检查网络后重试。");
                if(!retriedEntry && "GET".equals(req.getMethod()) && Academic.LOGIN.equals(req.getUrl().toString())){
                    retriedEntry=true;
                    message.setText("连接教务网时中断，正在重试…");
                    handler.postDelayed(()->{if(v==browser && !isFinishing())restart();},900);
                }
            }
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest req,WebResourceResponse response){
                if(v==browser && req.isForMainFrame())failed("学校网页返回 HTTP "+response.getStatusCode()+"，可点「重试」。");
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                if(v==browser){dispose();failed("登录页面已中断，请点「重试」重新打开。");}return true;
            }
        });
        browser.loadUrl(Academic.LOGIN);
    }
    static boolean isAppHandoff(String from,Uri to){
        if(from==null)return false;
        Uri origin=Uri.parse(from);
        return "https".equals(origin.getScheme()) && "jaccount.sjtu.edu.cn".equals(origin.getHost())
            && "jaccount".equals(to.getScheme()) && "login".equals(to.getHost());
    }
    private void failed(String text){
        pageFailed=true;handler.removeCallbacks(slow);progress.setVisibility(View.GONE);message.setText(text);
        if(browser!=null)browser.setVisibility(View.GONE);
    }
    private void verify(boolean explicit){
        if(checking){verifyAgain=true;return;}
        checking=true;int attempt=generation;
        message.setText("正在确认教务登录状态…");
        io.execute(()->{
            boolean ok=false;String note="尚未登录成功，请完成学校登录后再检查。";
            try{ok=Academic.hasSession(kind);if(ok)CookieManager.getInstance().flush();}
            catch(Exception e){note="教务查询失败："+e.getMessage();}
            boolean success=ok;String text=note;
            runOnUiThread(()->{
                if(attempt!=generation || isFinishing() || isDestroyed())return;
                checking=false;
                if(success){setResult(RESULT_OK);finish();}
                else if(verifyAgain){verifyAgain=false;verify(true);}
                else if(explicit || browser==null || !"jaccount.sjtu.edu.cn".equals(Uri.parse(browser.getUrl()==null?"":browser.getUrl()).getHost()))message.setText(text);
                else message.setText("请在学校页面完成 jAccount 登录。");
            });
        });
    }
    @Override protected void onResume(){super.onResume();if(handedOff){handedOff=false;verify(true);}}
    @Override public void onBackPressed(){finish();}
    @Override protected void onDestroy(){dispose();io.shutdownNow();super.onDestroy();}
}
