package cn.sjtu.canvashelper;

import android.util.Xml;
import org.xmlpull.v1.XmlPullParser;
import java.io.*;
import java.util.*;
import java.util.zip.*;

/** A lightweight reading view for OOXML files. Drawings and print layout stay in the original. */
final class OfficeText {
    private static final int MAX=1_500_000;
    private static List<ZipEntry> entries(ZipFile zip,String pattern) {
        List<ZipEntry> list=new ArrayList<>();
        Enumeration<? extends ZipEntry> all=zip.entries();
        while(all.hasMoreElements()) {
            ZipEntry e=all.nextElement();
            if(e.getName().matches(pattern))list.add(e);
        }
        list.sort(Comparator.comparingInt(e->Integer.parseInt(e.getName().replaceAll("\\D",""))));
        return list;
    }
    static String read(File file,String extension) throws Exception {
        StringBuilder text=new StringBuilder();
        List<String> strings=new ArrayList<>();
        try(ZipFile zip=new ZipFile(file)){
            if(extension.equals("docx")) parse(zip,zip.getEntry("word/document.xml"),text,strings,false);
            if(extension.equals("pptx")){
                int n=0;
                for(ZipEntry e:entries(zip,"ppt/slides/slide[0-9]+\\.xml")) {
                    text.append("\n第 ").append(++n).append(" 页\n\n"); parse(zip,e,text,strings,false);
                }
            }
            if(extension.equals("xlsx")){
                ZipEntry shared=zip.getEntry("xl/sharedStrings.xml");
                if(shared!=null)parse(zip,shared,new StringBuilder(),strings,true);
                int n=0;
                for(ZipEntry e:entries(zip,"xl/worksheets/sheet[0-9]+\\.xml")){
                    text.append("\n工作表 ").append(++n).append("\n\n"); parse(zip,e,text,strings,false);
                }
            }
        }
        return text.toString().trim();
    }
    private static void parse(ZipFile zip,ZipEntry entry,StringBuilder out,List<String> shared,boolean dictionary) throws Exception {
        if(entry==null)throw new IOException("文档缺少正文");
        if(entry.getSize()>24L*1024*1024)throw new IOException("文档超出文字预览范围，请下载原件");
        try(InputStream in=zip.getInputStream(entry)){
            XmlPullParser xml=Xml.newPullParser();
            xml.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL,false);
            xml.setInput(in,null);
            boolean ref=false;
            StringBuilder item=new StringBuilder();
            for(int ev=xml.getEventType();ev!=XmlPullParser.END_DOCUMENT;ev=xml.next()){
                String name=xml.getName();
                if(ev==XmlPullParser.START_TAG){
                    if("si".equals(name))item.setLength(0);
                    if("c".equals(name))ref="s".equals(xml.getAttributeValue(null,"t"));
                    if("t".equals(name) || "v".equals(name)){
                        String value=xml.nextText();
                        if(dictionary)item.append(value);
                        else if(ref && "v".equals(name)){
                            int i=Integer.parseInt(value);
                            if(i>=0 && i<shared.size())out.append(shared.get(i));
                        } else out.append(value);
                    }
                    if("br".equals(name))out.append('\n');
                }
                if(ev==XmlPullParser.END_TAG){
                    if("si".equals(name))shared.add(item.toString());
                    if("p".equals(name)||"row".equals(name))out.append('\n');
                    if("c".equals(name)||"tc".equals(name))out.append("   ");
                }
                if(out.length()>MAX || shared.size()>150000)throw new IOException("文档较长，请下载原件查看");
            }
        }
    }
}
