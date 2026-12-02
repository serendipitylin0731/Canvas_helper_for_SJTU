package cn.sjtu.canvashelper;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

public final class ChatPhotoProvider extends ContentProvider {
    static File file(Context context,Uri uri){
        String name=uri.getLastPathSegment();
        if(uri.getPathSegments().size()!=1||name==null||!name.matches("[0-9a-f-]{36}\\.jpg"))throw new IllegalArgumentException();
        File dir=new File(context.getCacheDir(),"course-camera");
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IllegalStateException("相机缓存不可用");
        return new File(dir,name);
    }
    @Override public boolean onCreate(){
        File dir=new File(getContext().getCacheDir(),"course-camera");
        File[] old=dir.listFiles();if(old!=null)for(File item:old)if(item.lastModified()<System.currentTimeMillis()-86400000L)item.delete();
        return true;
    }
    @Override public String getType(Uri uri){return "image/jpeg";}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        File target=file(getContext(),uri);
        if(!target.isFile())throw new FileNotFoundException();
        return ParcelFileDescriptor.open(target,ParcelFileDescriptor.parseMode(mode));
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String order){
        File target=file(getContext(),uri);
        String[] cols=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
        MatrixCursor cursor=new MatrixCursor(cols);MatrixCursor.RowBuilder row=cursor.newRow();
        for(String col:cols)row.add(OpenableColumns.DISPLAY_NAME.equals(col)?target.getName():OpenableColumns.SIZE.equals(col)?target.length():null);
        return cursor;
    }
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues values,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String s,String[] a){throw new UnsupportedOperationException();}
}
