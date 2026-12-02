package cn.sjtu.canvashelper;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.SurfaceTexture;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.util.ArrayList;
import java.util.Locale;

/** Both TextureViews stay attached across layout changes so swapping views never restarts playback. */
public final class RecordingPlayerActivity extends Activity {
    private final ArrayList<Track> tracks=new ArrayList<>();
    private final Handler clock=new Handler(android.os.Looper.getMainLooper());
    private CourseAssistant assistant;
    private FrameLayout stage;
    private LinearLayout root, modes;
    private TextView status, elapsed;
    private SeekBar progress;
    private Button play, swap, layout;
    private Track timebase;
    private int primary, secondary, position, duration;
    private boolean dual, playing, active, dragging, download;
    private float left=.96f, top=.04f;

    @Override public void onCreate(Bundle saved) {
        Screen.theme(this);
        super.onCreate(saved);
        root=new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL);
        LinearLayout header=new LinearLayout(this); header.setGravity(Gravity.CENTER_VERTICAL);
        Button back=Screen.button(this,"‹ 返回"); back.setOnClickListener(v->finish()); header.addView(back);
        TextView title=Screen.label(this,getIntent().getStringExtra("title"),16);
        title.setMaxLines(2);header.addView(title,new LinearLayout.LayoutParams(0,-2,1));root.addView(header);
        long course=getIntent().getLongExtra("course",0);
        if(course>0)assistant=new CourseAssistant(this,header,course,title.getText().toString(),this::sharePage);
        stage=new FrameLayout(this);stage.setBackgroundColor(Color.BLACK);root.addView(stage,new LinearLayout.LayoutParams(-1,0,1));
        status=Screen.label(this,"正在载入录播…",14);root.addView(status);
        progress=new SeekBar(this);root.addView(progress);
        LinearLayout transport=new LinearLayout(this);transport.setGravity(Gravity.CENTER_VERTICAL);root.addView(transport);
        play=Screen.button(this,"播放");transport.addView(play);
        elapsed=Screen.label(this,"",14);transport.addView(elapsed);
        modes=new LinearLayout(this);modes.setGravity(Gravity.CENTER_VERTICAL);root.addView(modes);
        setContentView(root);Screen.bars(this,root);
        try {
            JSONObject media=new JSONObject(getIntent().getStringExtra("media"));
            JSONArray angles=media.getJSONArray("tracks");download=media.optBoolean("download");
            if(angles.length()==0)throw new JSONException("empty");
            int board=-1,computer=-1;
            for(int i=0;i<angles.length();i++){
                JSONObject a=angles.getJSONObject(i);
                tracks.add(new Track(a.getString("label"),a.getString("url")));
                if(a.optInt("number")==1)board=i;
                if(a.optInt("number")==5)computer=i;
            }
            primary=saved==null?0:saved.getInt("primary");
            secondary=saved==null?Math.min(1,tracks.size()-1):saved.getInt("secondary");
            if(saved==null && board>=0 && computer>=0){primary=board;secondary=computer;}
            dual=tracks.size()>1 && (saved==null || saved.getBoolean("dual"));
            position=saved==null?0:saved.getInt("ms"); playing=saved==null || saved.getBoolean("playing");
            if(saved!=null){left=saved.getFloat("left",left);top=saved.getFloat("top",top);saving=saved.getString("saving");}
            for(Track track:tracks)stage.addView(track.view);
        }catch(Exception e){status.setText("播放信息已失效，请返回课程重新打开");return;}
        play.setOnClickListener(v->{playing=!playing;transport();if(!playing)alignViews();});
        swap=Screen.button(this,"");swap.setOnClickListener(v->nextAngle());modes.addView(swap);
        layout=Screen.button(this,"");layout.setOnClickListener(v->{dual=!dual;arrange();transport();alignViews();});modes.addView(layout);
        if(download){Button save=Screen.button(this,"下载");save.setOnClickListener(v->saveFile());modes.addView(save);}
        stage.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{if(r-l!=or-ol||b-t!=ob-ot)stage.post(this::arrange);});
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onStartTrackingTouch(SeekBar bar){dragging=true;}
            public void onProgressChanged(SeekBar bar,int value,boolean user){if(user)elapsed.setText(time(value)+" / "+time(duration));}
            public void onStopTrackingTouch(SeekBar bar){seek(bar.getProgress());dragging=false;}
        });
        arrange();
    }

    private void sharePage(String model,boolean snapshot,CourseAssistant.Reply reply){
        if(tracks.isEmpty() || !tracks.get(primary).ready){reply.fail("录播尚未就绪，请稍后重试");return;}
        readPosition();
        String info="播放位置 "+time(position)+"；主画面 · "+tracks.get(primary).name;
        if(dual)info+="，小窗 · "+tracks.get(secondary).name;
        PageCapture.image(this,stage,getIntent().getStringExtra("title"),info,model,reply);
    }

    private final class Track implements TextureView.SurfaceTextureListener {
        final String name,url;
        final TextureView view;
        MediaPlayer player;
        boolean ready, seeking, failed, hasAudio, ended;
        int length, seekTarget=-1, queuedSeek=-1;
        int width=16,height=9;
        Track(String name,String url){
            this.name=name;this.url=url;view=new TextureView(RecordingPlayerActivity.this);
            view.setOpaque(false);view.setSurfaceTextureListener(this);
            view.setOnTouchListener(new View.OnTouchListener(){
                float downX,downY,originalX,originalY; boolean moved;
                public boolean onTouch(View v,MotionEvent e){
                    if(!dual || tracks.indexOf(Track.this)!=secondary)return false;
                    if(e.getAction()==MotionEvent.ACTION_DOWN){downX=e.getRawX();downY=e.getRawY();originalX=v.getX();originalY=v.getY();moved=false;return true;}
                    if(e.getAction()==MotionEvent.ACTION_MOVE){
                        float dx=e.getRawX()-downX,dy=e.getRawY()-downY;
                        if(Math.abs(dx)+Math.abs(dy)>ViewConfiguration.get(RecordingPlayerActivity.this).getScaledTouchSlop())moved=true;
                        if(moved){
                            android.graphics.Rect frame=mainBounds();
                            left=clamp((originalX+dx-frame.left)/Math.max(1,frame.width()-v.getWidth()));
                            top=clamp((originalY+dy-frame.top)/Math.max(1,frame.height()-v.getHeight()));
                            place(Track.this,true);
                        }
                        return true;
                    }
                    if(e.getAction()==MotionEvent.ACTION_UP && !moved)exchange();
                    return true;
                }
            });
        }
        public void onSurfaceTextureAvailable(SurfaceTexture texture,int w,int h){
            int index=tracks.indexOf(this);
            if((index==primary || index==secondary) && player==null)prepare(texture);
        }
        void prepare(SurfaceTexture texture){
            release(); failed=false; player=new MediaPlayer();MediaPlayer p=player;
            try {
                p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build());
                p.setVolume(0,0);
                Surface surface=new Surface(texture);try{p.setSurface(surface);}finally{surface.release();}
                p.setOnPreparedListener(mp->{if(player!=mp)return;readPosition();ready=true;length=mp.getDuration();
                    hasAudio=false;
                    for(MediaPlayer.TrackInfo t:mp.getTrackInfo())if(t.getTrackType()==MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO){hasAudio=true;break;}
                    jump(position);arrange();transport();});
                p.setOnVideoSizeChangedListener((mp,w,h)->{if(player==mp && w>0 && h>0){width=w;height=h;arrange();}});
                p.setOnSeekCompleteListener(mp->{
                    if(player!=mp)return;
                    seeking=false;
                    int next=queuedSeek;
                    queuedSeek=-1;
                    if(next>=0 && next!=seekTarget)jump(next);
                    transport();
                });
                p.setOnCompletionListener(mp->{
                    if(player!=mp || seeking)return;
                    ended=true;
                    if(Track.this==timebase){playing=false;seek(0);transport();}
                });
                p.setOnErrorListener((mp,w,e)->{if(player==mp)error();return true;});
                p.setDataSource(RecordingPlayerActivity.this,Uri.parse(url));p.prepareAsync();
            }catch(Exception e){error();}
        }
        void error(){
            failed=true;release();transport();arrange();
        }
        void jump(int ms){
            if(!ready)return;
            int target=Math.max(0,Math.min(ms,length-1));
            if(seeking){queuedSeek=target;return;}
            seeking=true;ended=false;seekTarget=target;
            player.seekTo(target,MediaPlayer.SEEK_CLOSEST);
        }
        void release(){
            ready=false;seeking=false;ended=false;queuedSeek=-1;seekTarget=-1;
            if(player!=null){player.release();player=null;}
        }
        public void onSurfaceTextureSizeChanged(SurfaceTexture t,int w,int h){}
        public void onSurfaceTextureUpdated(SurfaceTexture t){}
        public boolean onSurfaceTextureDestroyed(SurfaceTexture t){release();return true;}
    }
    private void readPosition(){
        if(timebase!=null && timebase.ready && !timebase.seeking && !dragging)
            position=timebase.player.getCurrentPosition();
    }
    private void updateTimebase(){
        Track main=tracks.get(primary),small=tracks.get(secondary);
        Track next=timebase;
        if(next==null || !next.ready || (next!=main && next!=small))next=null;
        // Prefer the longer recording for the shared timeline. Swapping the two pictures keeps this clock.
        if(main.ready && (next==null || main.length>next.length))next=main;
        if(small.ready && (next==null || small.length>next.length))next=small;
        if(next!=timebase){
            readPosition();
            timebase=next;
            if(next!=null){
                next.jump(position);
                duration=next.length;
                progress.setMax(duration);
            }
        }
    }
    private void align(Track t,int tolerance){
        if(!t.ready || t==timebase || (t.ended && position>=t.length-1))return;
        int target=Math.max(0,Math.min(position,t.length-1));
        int current=t.seeking ? (t.queuedSeek>=0?t.queuedSeek:t.seekTarget) : t.player.getCurrentPosition();
        if(Math.abs(current-target)>tolerance)t.jump(target);
    }
    private void alignViews(){
        readPosition();
        align(tracks.get(primary),playing?150:30);
        align(tracks.get(secondary),playing?150:30);
    }
    private void chooseAngles(int nextPrimary,int nextSecondary){
        readPosition();
        primary=nextPrimary;secondary=nextSecondary;
        arrange();transport();alignViews();
    }
    private void nextAngle(){
        if(tracks.size()==2){exchange();return;}
        String[] labels=new String[tracks.size()];for(int i=0;i<labels.length;i++)labels[i]=tracks.get(i).name;
        new android.app.AlertDialog.Builder(this).setTitle("选择主画面").setItems(labels,(d,i)->{if(i!=primary)chooseAngles(i,primary);}).show();
    }
    private void exchange(){chooseAngles(secondary,primary);}
    private static float clamp(float f){return Math.max(0,Math.min(1,f));}
    private android.graphics.Rect mainBounds(){
        int width=stage.getWidth(),height=stage.getHeight();
        Track main=tracks.get(primary);
        float scale=Math.min((float)width/main.width,(float)height/main.height);
        int w=Math.round(main.width*scale),h=Math.round(main.height*scale);
        int x=(width-w)/2,y=(height-h)/2;
        return new android.graphics.Rect(x,y,x+w,y+h);
    }
    private void place(Track t,boolean mini){
        android.graphics.Rect frame=mainBounds();
        if(frame.isEmpty())return;
        int w=frame.width(),h=frame.height();
        if(mini){
            float scale=Math.min(w*.40f/t.width,h*.40f/t.height);
            w=Math.max(1,Math.round(t.width*scale));h=Math.max(1,Math.round(t.height*scale));
        }
        t.view.setLayoutParams(new FrameLayout.LayoutParams(w,h));
        t.view.setX(frame.left+(frame.width()-w)*(mini?left:0));
        t.view.setY(frame.top+(frame.height()-h)*(mini?top:0));
        t.view.setContentDescription((mini?"小窗 · ":"主画面 · ")+t.name);
    }
    private void arrange(){
        if(tracks.isEmpty()||swap==null)return;
        for(int i=0;i<tracks.size();i++){
            Track t=tracks.get(i);boolean show=i==primary || (dual && i==secondary);
            boolean selected=i==primary || i==secondary;
            t.view.setVisibility(selected?View.VISIBLE:View.GONE);
            if(!selected){t.release();t.failed=false;}
            else if(t.view.isAvailable() && t.player==null && !t.failed)t.prepare(t.view.getSurfaceTexture());
            t.view.setAlpha(show?1:0);if(show)place(t,i!=primary);
        }
        tracks.get(primary).view.bringToFront();
        if(dual)tracks.get(secondary).view.bringToFront();
        swap.setVisibility(tracks.size()>1?View.VISIBLE:View.GONE);layout.setVisibility(swap.getVisibility());
        swap.setText(dual?"交换主副画面":"切换视角");layout.setText(dual?"单画面":"大小窗");
        Track problem=tracks.get(primary).failed?tracks.get(primary):tracks.get(secondary).failed?tracks.get(secondary):null;
        if(problem!=null){
            status.setText(problem.name+"载入失败，点此重试");
            status.setOnClickListener(v->{if(problem.failed && problem.view.isAvailable())problem.prepare(problem.view.getSurfaceTexture());});
        }else{
            status.setText("主画面 · "+tracks.get(primary).name+(dual?"     小窗 · "+tracks.get(secondary).name:""));
            status.setOnClickListener(null);
        }
    }
    private void seek(int ms){position=ms;for(Track t:tracks)t.jump(ms);}
    private void transport(){
        if(tracks.isEmpty())return;
        updateTimebase();
        boolean run=active && playing;
        Track sound=null;
        for(Track t:tracks)if(t.ready && t.hasAudio){sound=t;break;}
        for(Track t:tracks)if(t.ready){
            float vol=t==sound?1:0;t.player.setVolume(vol,vol);
            if(run && !t.seeking && !t.ended && !t.player.isPlaying())t.player.start();
            if(!run && t.player.isPlaying())t.player.pause();
        }
        play.setText(playing?"暂停":"播放");
        if(run)stage.setKeepScreenOn(true);else stage.setKeepScreenOn(false);
    }
    private static String time(int ms){return String.format(Locale.ROOT,"%d:%02d",ms/60000,ms/1000%60);}
    private final Runnable tick=new Runnable(){public void run(){
        if(!active||tracks.isEmpty())return;
        Track ref=timebase;
        if(ref!=null && ref.ready && !ref.seeking && !dragging){
            readPosition();
            if(progress.getProgress()!=position)progress.setProgress(position);
            String label=time(position)+" / "+time(duration);
            if(!label.contentEquals(elapsed.getText()))elapsed.setText(label);
            if(playing && ref.player.isPlaying()){
                for(Track t:tracks)if(!t.seeking)align(t,650);
            }
        }
        clock.postDelayed(this,400);
    }};
    private String saving;
    private void saveFile(){
        Track t=tracks.get(primary);saving=t.url;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("video/mp4").putExtra(Intent.EXTRA_TITLE,getIntent().getStringExtra("title")+"-"+t.name+".mp4"),1);
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=1||result!=RESULT_OK||data==null||data.getData()==null||saving==null)return;
        String url=saving;Uri dest=data.getData();
        new Thread(()->{
            try{java.net.HttpURLConnection h=Canvas.download(new java.net.URL(url),null,false);
                try(java.io.InputStream in=h.getInputStream();java.io.OutputStream out=getContentResolver().openOutputStream(dest)){
                    if(out==null)throw new java.io.IOException();Canvas.copy(in,out,Long.MAX_VALUE);
                }finally{h.disconnect();}
                runOnUiThread(()->Toast.makeText(this,"录播已保存",Toast.LENGTH_SHORT).show());
            }catch(Exception e){runOnUiThread(()->Toast.makeText(this,"下载失败，请重试",Toast.LENGTH_LONG).show());}
        },"recording-download").start();
    }
    @Override protected void onResume(){super.onResume();active=true;transport();clock.post(tick);}
    @Override protected void onPause(){active=false;clock.removeCallbacks(tick);transport();readPosition();super.onPause();}
    @Override protected void onSaveInstanceState(Bundle out){super.onSaveInstanceState(out);
        out.putInt("primary",primary);out.putInt("secondary",secondary);out.putInt("ms",position);out.putBoolean("playing",playing);
        out.putBoolean("dual",dual);out.putFloat("left",left);out.putFloat("top",top);out.putString("saving",saving);}
    @Override protected void onDestroy(){if(assistant!=null)assistant.close();clock.removeCallbacksAndMessages(null);for(Track t:tracks)t.release();super.onDestroy();}
}
