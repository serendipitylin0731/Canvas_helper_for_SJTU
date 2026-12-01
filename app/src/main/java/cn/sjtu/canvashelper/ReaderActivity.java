package cn.sjtu.canvashelper;

import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class ReaderActivity extends Activity {
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private LinearLayout root,bar;
    private FrameLayout body;
    private String name,mime,url,mode;
    private long id,course;
    private File cache;
    private PdfRenderer pdf;
    private WebView browser;
    private VideoView player;
    private int page;
    private volatile boolean closed;
    private String downloadUrl,downloadName;
    private boolean downloadCookies;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Intent i=getIntent();
        name=i.getStringExtra("name"); mode=i.getStringExtra("mode");
        url=i.getStringExtra("url");mime=i.getStringExtra("mime");
        id=i.getLongExtra("id",0);course=i.getLongExtra("course",0);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);
        action("‹ 返回",v->finish());
        TextView title=Screen.label(this,name,16);title.setSingleLine(true);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        bar.addView(title,new LinearLayout.LayoutParams(0,-2,1));
        if("file".equals(mode))action("下载",v->pickSave(url,name,mime,false));
        if("academic".equals(mode))action("完成登录",v->{setResult(RESULT_OK);finish();});
        body=new FrameLayout(this);
        root.addView(bar);root.addView(body,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root); Screen.bars(this,root);
        if("file".equals(mode))loadFile();else web(url);
    }
    private void action(String text,View.OnClickListener click){Button b=Screen.button(this,text);b.setOnClickListener(click);bar.addView(b);}
    private void show(View v){body.removeAllViews();body.addView(v);}
    private void status(String text){TextView t=Screen.label(this,text,16);t.setGravity(Gravity.CENTER);show(t);}
    private void failure(String text){
        LinearLayout box=new LinearLayout(this);box.setGravity(Gravity.CENTER);box.setOrientation(LinearLayout.VERTICAL);
        box.addView(Screen.label(this,text,16));
        if(id>0){Button b=Screen.button(this,"在 Canvas 查看原件");b.setOnClickListener(v->web(Canvas.SITE+"/courses/"+course+"/files/"+id));box.addView(b);}
        show(box);
    }
    private void web(String address){
        if(address==null || !address.startsWith("https://")){failure("缺少可打开的 HTTPS 地址");return;}
        browser=new WebView(this);
        WebSettings settings=browser.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setSupportZoom(true);settings.setBuiltInZoomControls(true);settings.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser,true);
        browser.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !"https".equals(r.getUrl().getScheme());}
            @Override public void onPageFinished(WebView v,String u){CookieManager.getInstance().flush();}
        });
        browser.setWebChromeClient(new WebChromeClient());
        browser.setDownloadListener((u,agent,disposition,type,len)->pickSave(u,URLUtil.guessFileName(u,disposition,type),type,true));
        show(browser);browser.loadUrl(address);
    }
    private void loadFile(){
        status("正在打开文件…");
        String ext=name.contains(".")?name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT):"";
        boolean video=mime.startsWith("video/")||ext.matches("mp4|webm|m4v|mov|3gp");
        if(video){
            io.execute(()->{
                try {
                    String signed=new Canvas(Vault.token(this)).object("files/"+id+"/public_url").getString("public_url");
                    runOnUiThread(()->{if(closed)return;player=new VideoView(this);
                        MediaController controls=new MediaController(this);controls.setAnchorView(player);player.setMediaController(controls);
                        player.setOnErrorListener((mp,w,e)->{failure("系统播放器无法播放该视频，可打开原件或下载");return true;});
                        show(player);player.setVideoURI(Uri.parse(signed));player.start();});
                } catch(Exception e){error(e);}
            });return;
        }
        boolean isPdf=ext.equals("pdf")||mime.equals("application/pdf");
        boolean image=mime.startsWith("image/")||ext.matches("jpe?g|png|gif|webp|bmp");
        boolean office=ext.matches("docx|pptx|xlsx");
        boolean text=mime.startsWith("text/")||ext.matches("txt|md|csv|json|log|xml|py|java|c|cpp");
        if(!isPdf && !image && !office && !text){web(Canvas.SITE+"/courses/"+course+"/files/"+id);return;}
        io.execute(()->{
            try {
                cache=File.createTempFile("preview-",".tmp",getCacheDir());
                HttpURLConnection h=Canvas.download(new URL(url),Vault.token(this),false);
                try(InputStream in=h.getInputStream();OutputStream out=new FileOutputStream(cache)){Canvas.copy(in,out,160L*1024*1024);}finally{h.disconnect();}
                if(closed)return;
                if(isPdf){
                    PdfRenderer doc=new PdfRenderer(ParcelFileDescriptor.open(cache,ParcelFileDescriptor.MODE_READ_ONLY));
                    runOnUiThread(()->{if(closed){doc.close();return;}pdf=doc;pdfPage(0);});
                } else if(image){
                    BitmapFactory.Options opt=new BitmapFactory.Options();opt.inJustDecodeBounds=true;BitmapFactory.decodeFile(cache.getPath(),opt);
                    opt.inJustDecodeBounds=false;opt.inSampleSize=1;
                    while(Math.max(opt.outWidth,opt.outHeight)/opt.inSampleSize>3000)opt.inSampleSize*=2;
                    Bitmap b=BitmapFactory.decodeFile(cache.getPath(),opt);
                    if(b==null)throw new IOException("无法解码图片");
                    runOnUiThread(()->{if(!closed){ImageView img=new ImageView(this);img.setImageBitmap(b);show(img);}});
                } else {
                    String content;
                    if(office)content=OfficeText.read(cache,ext);
                    else try(InputStream in=new FileInputStream(cache)){content=Canvas.read(in,3*1024*1024);}
                    String display=content.isEmpty()?"此文档没有可显示的文字，请查看原件":content;
                    runOnUiThread(()->{if(closed)return;ScrollView scroll=new ScrollView(this);
                        TextView txt=Screen.label(this,display,16);int p=Screen.dp(this,18);txt.setPadding(p,p,p,p);
                        txt.setTextIsSelectable(true);scroll.addView(txt);show(scroll);});
                }
            }catch(Exception e){error(e);}finally{if(closed && cache!=null)cache.delete();}
        });
    }
    private void pdfPage(int requested){
        page=Math.max(0,Math.min(requested,pdf.getPageCount()-1));
        LinearLayout column=new LinearLayout(this);column.setOrientation(LinearLayout.VERTICAL);
        LinearLayout nav=new LinearLayout(this);nav.setGravity(Gravity.CENTER);
        Button prev=Screen.button(this,"上一页"),next=Screen.button(this,"下一页");
        prev.setEnabled(page>0);next.setEnabled(page+1<pdf.getPageCount());
        prev.setOnClickListener(v->pdfPage(page-1));next.setOnClickListener(v->pdfPage(page+1));
        nav.addView(prev);nav.addView(Screen.label(this,(page+1)+" / "+pdf.getPageCount(),14));nav.addView(next);column.addView(nav);
        ScrollView sc=new ScrollView(this);ImageView img=new ImageView(this);img.setAdjustViewBounds(true);sc.addView(img);column.addView(sc);show(column);
        try(PdfRenderer.Page p=pdf.openPage(page)){
            float scale=Math.min(1800f/p.getWidth(),2600f/p.getHeight());
            Bitmap b=Bitmap.createBitmap(Math.max(1,(int)(p.getWidth()*scale)),Math.max(1,(int)(p.getHeight()*scale)),Bitmap.Config.ARGB_8888);
            b.eraseColor(Color.WHITE);p.render(b,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);img.setImageBitmap(b);
        }
    }
    private void pickSave(String u,String n,String t,boolean cookies){
        if(u==null || !u.startsWith("https://")){Toast.makeText(this,"此资源没有可下载的 HTTPS 链接",Toast.LENGTH_LONG).show();return;}
        downloadUrl=u;downloadName=n;downloadCookies=cookies;
        Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(t==null?"application/octet-stream":t).putExtra(Intent.EXTRA_TITLE,n);
        startActivityForResult(pick,11);
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=11 || result!=RESULT_OK || data==null || data.getData()==null)return;
        Uri target=data.getData();String src=downloadUrl;boolean cookies=downloadCookies;
        Toast.makeText(this,"正在下载 "+downloadName,Toast.LENGTH_SHORT).show();
        io.execute(()->{
            try{
                HttpURLConnection h=Canvas.download(new URL(src),cookies?null:Vault.token(this),cookies);
                try(InputStream in=h.getInputStream();OutputStream out=getContentResolver().openOutputStream(target,"w")){
                    if(out==null)throw new IOException("无法写入所选位置");
                    Canvas.copy(in,out,Long.MAX_VALUE);
                }finally{h.disconnect();}
                runOnUiThread(()->Toast.makeText(this,"文件已保存",Toast.LENGTH_LONG).show());
            }catch(Exception e){runOnUiThread(()->Toast.makeText(this,"下载失败，请重新下载："+e.getMessage(),Toast.LENGTH_LONG).show());}
        });
    }
    private void error(Exception e){runOnUiThread(()->{if(!closed)failure("预览失败："+(e.getMessage()==null?"读取出错":e.getMessage()));});}
    @Override public void onBackPressed(){if(browser!=null && browser.canGoBack())browser.goBack();else super.onBackPressed();}
    @Override protected void onDestroy(){closed=true;if(browser!=null)browser.destroy();if(player!=null)player.stopPlayback();if(pdf!=null)pdf.close();
        io.shutdown();if(cache!=null)cache.delete();super.onDestroy();}
}
