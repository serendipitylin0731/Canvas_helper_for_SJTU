package cn.sjtu.canvashelper;

import android.app.Activity;
import android.app.Instrumentation;
import android.net.Uri;
import android.os.Bundle;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Isolated transport fixtures exercise the exact submission client without contacting Canvas. */
public final class ContractChecks extends Instrumentation {
    final List<FixtureConnection> requests=new ArrayList<>();
    int uploadStatus=303;
    @Override public void onCreate(Bundle arguments){super.onCreate(arguments);start();}
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            URL.setURLStreamHandlerFactory(protocol->"https".equals(protocol)?new URLStreamHandler(){
                @Override protected URLConnection openConnection(URL url){
                    FixtureConnection f=new FixtureConnection(url,uploadStatus);requests.add(f);return f;
                }
            }:null);
            require(Academic.expired(901,null),"SJTU expired AJAX session");
            require(!Academic.expired(200,null),"Active academic response");
            require(!Academic.expired(503,null),"Network errors must remain retryable");
            Uri appLogin=Uri.parse("jaccount://login?uuid=fixture");
            require(AcademicLoginActivity.isAppHandoff("https://jaccount.sjtu.edu.cn/jaccount/jalogin",appLogin),"School app login handoff");
            require(!AcademicLoginActivity.isAppHandoff("https://unrelated.example/",appLogin),"Foreign app login handoff");
            AiMessageChecks.run();
            checkJobPermission();
            Canvas api=new Canvas("fixture-token");
            require(api.list("courses").length()==2,"Missing page two");
            File file=File.createTempFile("canvas-check",".txt",getTargetContext().getCacheDir());
            try {
                try(FileOutputStream out=new FileOutputStream(file)){out.write("assignment fixture".getBytes(UTF_8));}
                Canvas.Pick pick=new Canvas.Pick(Uri.fromFile(file),"作业.txt","text/plain",file.length());
                JSONObject submission=api.submit(2,5,Collections.singletonList(pick),getTargetContext().getContentResolver());
                require(submission.getInt("attempt")==1,"Missing submission receipt");
                FixtureConnection upload=requests.stream().filter(f->f.urlHost().equals("store.example")).findFirst().get();
                String body=upload.sent.toString("UTF-8");
                require(upload.getRequestProperty("Authorization")==null,"Storage received Canvas token");
                require(body.indexOf("name=\"policy\"")<body.indexOf("name=\"file\""),"Multipart order");
                require(body.contains("assignment fixture"),"Missing file bytes");
                String payload=requests.get(requests.size()-1).sent.toString("UTF-8");
                require(new JSONObject(payload).getJSONObject("submission").getJSONArray("file_ids").getInt(0)==19,"Wrong confirmed file ID");
                uploadStatus=201;
                require(api.submit(2,5,Collections.singletonList(pick),getTargetContext().getContentResolver()).getInt("attempt")==1,"201 confirmation");
                checkDocument();
                int before=requests.size();
                try{api.submit(2,5,Collections.singletonList(new Canvas.Pick(Uri.fromFile(file),"invalid.exe","text/plain",1)),getTargetContext().getContentResolver());
                    throw new AssertionError("Unsupported extension accepted");}catch(IOException expected){require(requests.size()==before+1,"Invalid upload started");}
                result.putString("stream","\nPASS network reminders, pagination, multipart, cross-host credentials, confirmation, 201 and 303 receipts, DOCX routing, extension validation\n");
            }finally{file.delete();}
            finish(Activity.RESULT_OK,result);
        }catch(Throwable t){result.putString("stream","\nFAIL "+t);finish(Activity.RESULT_CANCELED,result);}
    }
    private void checkJobPermission() {
        android.content.Context context=getTargetContext();
        android.app.job.JobScheduler jobs=context.getSystemService(android.app.job.JobScheduler.class);
        // A connectivity constraint also requires ACCESS_NETWORK_STATE when targeting API 34+.
        int jobId=8901;
        try{
            int result=jobs.schedule(new android.app.job.JobInfo.Builder(jobId,
                new android.content.ComponentName(context,ReminderJob.class))
                .setRequiredNetworkType(android.app.job.JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(3600000).build());
            require(result==android.app.job.JobScheduler.RESULT_SUCCESS,"Network reminder job registration");
        }finally{jobs.cancel(jobId);}
    }
    private void checkDocument() throws Exception {
        File file=File.createTempFile("reading-check",".docx",getTargetContext().getCacheDir());
        try{
            try(java.util.zip.ZipOutputStream zip=new java.util.zip.ZipOutputStream(new FileOutputStream(file))){
                zip.putNextEntry(new java.util.zip.ZipEntry("word/document.xml"));
                zip.write("<w:document xmlns:w='urn:word'><w:p><w:t>示例正文</w:t></w:p></w:document>".getBytes(UTF_8));
                zip.closeEntry();
            }
            PreviewFormat doc=PreviewFormat.of("attachment","application/octet-stream").inspect(file);
            require(doc.kind==PreviewFormat.Kind.OFFICE && "docx".equals(doc.extension),"Word preview routing");
        }finally{file.delete();}
    }
    static void require(boolean condition,String message){if(!condition)throw new AssertionError(message);}
    static final class FixtureConnection extends HttpURLConnection {
        final ByteArrayOutputStream sent=new ByteArrayOutputStream();
        final int uploadStatus;
        FixtureConnection(URL u,int uploadStatus){super(u);this.uploadStatus=uploadStatus;}
        String urlHost(){return url.getHost();}
        public void connect(){} public void disconnect(){} public boolean usingProxy(){return false;}
        @Override public OutputStream getOutputStream(){return sent;}
        @Override public int getResponseCode(){return urlHost().equals("store.example")?uploadStatus:200;}
        @Override public String getHeaderField(String key){
            if(key.equals("Link") && url.getPath().endsWith("/courses") && !url.getQuery().contains("page=2"))
                return "<https://oc.sjtu.edu.cn/api/v1/courses?page=2>; rel=\"next\"";
            if(key.equals("Location") && urlHost().equals("store.example"))return Canvas.API+"files/19/confirm";
            return null;
        }
        @Override public InputStream getInputStream() throws IOException {
            String path=url.getPath(),body;
            if(path.endsWith("/courses"))body="[{}]";
            else if(path.endsWith("/assignments/5"))body="{\"submission_types\":[\"online_upload\"],\"allowed_extensions\":[\"txt\"]}";
            else if(path.endsWith("/self/files"))body="{\"upload_url\":\"https://store.example/upload\",\"upload_params\":{\"policy\":\"test\"}}";
            else if(path.endsWith("/confirm"))body="{\"id\":19}";
            else if(path.endsWith("/submissions"))body="{\"attempt\":1}";
            else throw new IOException("Unexpected route "+path);
            return new ByteArrayInputStream(body.getBytes(UTF_8));
        }
    }
}
