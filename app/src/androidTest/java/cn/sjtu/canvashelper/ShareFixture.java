package cn.sjtu.canvashelper;

import android.app.Activity;
import android.os.*;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.*;
import java.nio.charset.StandardCharsets;

/** A separate test APK shares a file in exactly the same way as a gallery or chat app. */
public final class ShareFixture extends Activity {
    static final Uri FILE=Uri.parse("content://cn.sjtu.canvashelper.test.fixture/homework");
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain").setPackage("cn.sjtu.canvashelper");
        share.putExtra(Intent.EXTRA_STREAM,FILE);
        share.setClipData(ClipData.newRawUri("assignment",FILE));
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(share);finish();
    }
    public static final class Files extends ContentProvider {
        private static final byte[] DATA="assignment fixture".getBytes(StandardCharsets.UTF_8);
        @Override public boolean onCreate(){return true;}
        @Override public String getType(Uri u){return "text/plain";}
        @Override public Cursor query(Uri u,String[] cols,String sel,String[] args,String order){
            if(!FILE.equals(u))throw new IllegalArgumentException();
            MatrixCursor cursor=new MatrixCursor(cols==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:cols);
            MatrixCursor.RowBuilder row=cursor.newRow();
            for(String col:cursor.getColumnNames())row.add(OpenableColumns.DISPLAY_NAME.equals(col)?"canvas-helper-fixture.txt":OpenableColumns.SIZE.equals(col)?DATA.length:null);
            return cursor;
        }
        @Override public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException {
            if(!FILE.equals(u)||!"r".equals(mode))throw new FileNotFoundException();
            return openPipeHelper(u,"text/plain",null,DATA,(output,uri,mime,options,bytes)->{
                try(OutputStream out=new ParcelFileDescriptor.AutoCloseOutputStream(output)){out.write(bytes);}catch(IOException ignored){}
            });
        }
        @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
        @Override public int update(Uri u,ContentValues v,String s,String[] args){throw new UnsupportedOperationException();}
        @Override public int delete(Uri u,String s,String[] args){throw new UnsupportedOperationException();}
    }
}
