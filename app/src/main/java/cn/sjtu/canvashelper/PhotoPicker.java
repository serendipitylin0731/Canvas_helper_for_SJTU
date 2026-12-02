package cn.sjtu.canvashelper;

import android.app.Activity;
import android.app.Fragment;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import java.io.File;
import java.util.ArrayList;
import java.util.UUID;

/** File inputs in the trusted chat UI use the system document picker or full-resolution camera. */
public final class PhotoPicker extends Fragment {
    private static final int PICK=1;
    private ValueCallback<Uri[]> callback;
    private Uri cameraUri;
    static void install(Activity activity,WebView web){
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> result,FileChooserParams params){
                String tag="coursePhotoPicker";
                PhotoPicker picker=(PhotoPicker)activity.getFragmentManager().findFragmentByTag(tag);
                if(picker==null){
                    picker=new PhotoPicker();
                    activity.getFragmentManager().beginTransaction().add(picker,tag).commitNowAllowingStateLoss();
                }
                picker.choose(result,params);
                return true;
            }
        });
    }
    private void choose(ValueCallback<Uri[]> result,WebChromeClient.FileChooserParams params){
        if(callback!=null){result.onReceiveValue(null);return;}
        callback=result;
        try{
            Intent intent;
            if(params.isCaptureEnabled()){
                String name=UUID.randomUUID()+".jpg";
                cameraUri=new Uri.Builder().scheme("content").authority(getActivity().getPackageName()+".photo").appendPath(name).build();
                File file=ChatPhotoProvider.file(getActivity(),cameraUri);
                if(!file.createNewFile())throw new java.io.IOException();
                intent=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,cameraUri);
                intent.setClipData(ClipData.newRawUri("photo",cameraUri));
                intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }else{
                intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
            }
            startActivityForResult(intent,PICK);
        }catch(Exception error){
            callback.onReceiveValue(null);callback=null;cameraUri=null;
            android.widget.Toast.makeText(getActivity(),"设备未提供可用的相机或图片选择器",android.widget.Toast.LENGTH_SHORT).show();
        }
    }
    @Override public void onActivityResult(int code,int result,Intent data){
        if(code!=PICK)return;
        ArrayList<Uri> uris=new ArrayList<>();
        if(result==Activity.RESULT_OK){
            if(cameraUri!=null)uris.add(cameraUri);
            else if(data!=null&&data.getClipData()!=null){
                for(int i=0;i<data.getClipData().getItemCount();i++)uris.add(data.getClipData().getItemAt(i).getUri());
            }else if(data!=null)uris.add(data.getData());
        }
        if(cameraUri!=null)getActivity().revokeUriPermission(cameraUri,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        // Only our camera output or documents explicitly granted by the Android picker.
        uris.removeIf(uri->uri==null||!"content".equals(uri.getScheme())||
                (!uri.equals(cameraUri)&&(getActivity().getPackageName()+".photo").equals(uri.getAuthority())));
        if(callback!=null)callback.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));
        callback=null;cameraUri=null;
    }
    @Override public void onDestroy(){if(callback!=null)callback.onReceiveValue(null);callback=null;super.onDestroy();}
}
