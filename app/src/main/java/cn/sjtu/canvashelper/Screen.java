package cn.sjtu.canvashelper;

import android.app.Activity;
import android.content.res.Configuration;
import android.content.Context;
import android.view.*;
import android.widget.*;
import android.os.Build;

final class Screen {
    static boolean dark(Context a){
        String t=Vault.prefs(a).getString("theme","system");
        return "dark".equals(t) || ("system".equals(t) && (a.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES);
    }
    static void theme(Activity a){a.setTheme(dark(a)?R.style.CanvasDark:R.style.CanvasLight);}
    static int bg(Context a){return a.getColor(dark(a)?R.color.canvas_dark_background:R.color.canvas_light_background);}
    static int ink(Context a){return a.getColor(dark(a)?R.color.canvas_dark_text:R.color.canvas_light_text);}
    static void bars(Activity a,View content){
        int bg=bg(a);
        a.getWindow().setStatusBarColor(bg); a.getWindow().setNavigationBarColor(bg);
        a.getWindow().getDecorView().setSystemUiVisibility(dark(a)?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        content.setBackgroundColor(bg);
        if(Build.VERSION.SDK_INT>=35){
            content.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets pad=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(pad.left,pad.top,pad.right,pad.bottom);return WindowInsets.CONSUMED;
            });
            content.requestApplyInsets();
        }
    }
    static int dp(Activity a,int n){return (int)(a.getResources().getDisplayMetrics().density*n+0.5);}
    static TextView label(Activity a,String s,int size){
        TextView t=new TextView(a);t.setTextColor(ink(a));t.setTextSize(size);t.setText(s);return t;
    }
    static Button button(Activity a,String s){
        Button b=new Button(a,null,android.R.attr.borderlessButtonStyle);b.setText(s);b.setTextColor(ink(a));b.setAllCaps(false);return b;
    }
}
