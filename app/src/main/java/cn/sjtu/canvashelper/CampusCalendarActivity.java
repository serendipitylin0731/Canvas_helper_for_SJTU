package cn.sjtu.canvashelper;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.*;

/** The calendar and the university sign-in share the app's existing school WebView profile. */
public final class CampusCalendarActivity extends Activity {
    private WebView browser;
    @Override public void onCreate(Bundle state){
        super.onCreate(state);Screen.theme(this);
        LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);
        Button close=Screen.button(this,"返回");close.setOnClickListener(v->finish());layout.addView(close);
        browser=new WebView(this);layout.addView(browser,new LinearLayout.LayoutParams(-1,0,1));setContentView(layout);
        browser.getSettings().setJavaScriptEnabled(true);browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setAllowFileAccess(false);browser.getSettings().setAllowContentAccess(false);
        browser.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                Uri uri=r.getUrl();String host=uri.getHost();
                return !"https".equals(uri.getScheme())||host==null||!host.endsWith(".sjtu.edu.cn");
            }
            @Override public void onPageFinished(WebView v,String url){
                Uri page=Uri.parse(url);
                if("https".equals(page.getScheme())&&"calendar.sjtu.edu.cn".equals(page.getHost())&&page.getPath()!=null&&page.getPath().startsWith("/ui/calendar")){
                    setResult(RESULT_OK);finish();
                }
            }
        });
        browser.loadUrl(CampusCalendar.ENTRY);
    }
    @Override public void onDestroy(){if(browser!=null){browser.stopLoading();browser.destroy();}super.onDestroy();}
}
