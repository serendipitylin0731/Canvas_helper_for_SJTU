package cn.sjtu.canvashelper;

import android.webkit.CookieManager;
import android.net.Uri;
import org.json.*;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.time.LocalDate;

final class CampusCalendar {
    static final String SITE="https://calendar.sjtu.edu.cn", ENTRY=SITE+"/ui/calendar";
    static final class LoginRequired extends IOException {
        LoginRequired(){super("交我办日历需要重新登录");}
    }
    static JSONArray events(String start) throws Exception {
        LocalDate day=LocalDate.parse(start);
        String endpoint=SITE+"/api/event/list?startDate="+Uri.encode(day+" 00:00")+"&endDate="+Uri.encode(day.plusDays(6)+" 23:59")+"&weekly=false&ids=";
        String cookie=CookieManager.getInstance().getCookie(endpoint);
        if(cookie==null||cookie.isEmpty())throw new LoginRequired();
        HttpURLConnection c=Canvas.open(new URL(endpoint));
        try{
            c.setRequestProperty("Cookie",cookie);c.setRequestProperty("Accept","application/json");c.setRequestProperty("Referer",ENTRY);
            int status=c.getResponseCode();
            if(status>=500||status==429)throw new IOException("交我办日历暂时不可用");
            if(status!=200||c.getContentType()==null||!c.getContentType().contains("json"))throw new LoginRequired();
            JSONObject obj;
            try(InputStream in=c.getInputStream()){obj=new JSONObject(Canvas.read(in,4*1024*1024));}
            if(!obj.optBoolean("success"))throw new IOException("交我办没有返回日程");
            JSONArray rows=obj.getJSONObject("data").getJSONArray("events"),items=new JSONArray();
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i),event=new JSONObject();
                for(String key:new String[]{"title","titleEn","eventId","calendarId","startTime","endTime","allDay","location","locationEn","calendarName","sourceName","eventType","src","courseCode","kch"})
                    if(!row.isNull(key))event.put(key,row.get(key));
                items.put(event);
            }
            return items;
        }finally{c.disconnect();}
    }
    private CampusCalendar(){}
}
