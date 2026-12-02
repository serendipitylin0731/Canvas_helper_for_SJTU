package cn.sjtu.canvashelper;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.IOException;
import java.util.concurrent.CompletableFuture;

/** Navigate the calendar's own SSO entry using the same WebView profile as the signed-in student. */
final class CampusCalendarSession {
    private final FrameLayout frame;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final Runnable timeout=()->finish(false);
    private CompletableFuture<Void> pending;
    private WebView page;

    CampusCalendarSession(FrameLayout frame){this.frame=frame;}

    // Called on the UI thread. Concurrent reads for different weeks share the same navigation.
    CompletableFuture<Void> resume(){
        if(pending!=null)return pending;
        CompletableFuture<Void> ready=new CompletableFuture<>();
        pending=ready;
        page=new WebView(frame.getContext());
        page.setAlpha(0);page.setFocusable(false);
        page.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        page.getSettings().setJavaScriptEnabled(true);page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);page.getSettings().setAllowContentAccess(false);
        page.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                Uri url=request.getUrl();
                String host=url.getHost();
                return !"https".equals(url.getScheme())||url.getUserInfo()!=null||(url.getPort()!=-1&&url.getPort()!=443)
                    ||!("calendar.sjtu.edu.cn".equals(host)||"jaccount.sjtu.edu.cn".equals(host));
            }
            @Override public void onPageFinished(WebView view,String address){
                if(view!=page||address==null||!address.equals(view.getUrl()))return;
                Uri url=Uri.parse(address);
                if("https".equals(url.getScheme())&&"calendar.sjtu.edu.cn".equals(url.getHost())
                    &&("/ui/calendar".equals(url.getPath())||"/ui/calendar/".equals(url.getPath())))finish(true);
                else if("jaccount.sjtu.edu.cn".equals(url.getHost())&&"/jaccount/jalogin".equals(url.getPath()))finish(false);
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){
                if(view==page&&request.isForMainFrame())finish(false);
            }
            @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){
                if(view==page)finish(false);
                return true;
            }
        });
        frame.addView(page,0,new FrameLayout.LayoutParams(1,1));
        ui.postDelayed(timeout,12000);
        page.loadUrl(CampusCalendar.ENTRY);
        return ready;
    }

    void cancel(){finish(false);}
    private void finish(boolean ready){
        if(pending==null)return;
        CompletableFuture<Void> result=pending;
        WebView old=page;page=null;pending=null;
        ui.removeCallbacks(timeout);frame.removeView(old);old.destroy();
        if(ready)result.complete(null);
        else result.completeExceptionally(new IOException("交我办日历需要重新登录"));
    }
}
