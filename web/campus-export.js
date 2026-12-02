(async()=>{
  if(location.origin!=='https://calendar.sjtu.edu.cn'){alert('请先打开交大日历并登录。');return;}
  try{
    const input=prompt('请输入要导出的一周中的任意日期（YYYY-MM-DD）','__SELECTED_MONDAY__');
    if(input===null)return;
    const date=new Date(input+'T00:00:00Z');
    if(!/^\d{4}-\d\d-\d\d$/.test(input)||!Number.isFinite(+date)||date.toISOString().slice(0,10)!==input)throw Error('请输入有效日期');
    date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
    const first=date.toISOString().slice(0,10);date.setUTCDate(date.getUTCDate()+6);
    const last=date.toISOString().slice(0,10);
    const query=new URLSearchParams({startDate:first+' 00:00',endDate:last+' 23:59',weekly:'false',ids:''});
    const response=await fetch('/api/event/list?'+query,{credentials:'same-origin'});
    const data=await response.json();
    if(!response.ok||!data.success||!Array.isArray(data.data?.events))throw Error('请先在交大日历中完成登录。');
    const rows=data.data.events.map(({eventId,calendarId,title,titleEn,startTime,endTime,allDay,location,locationEn,calendarName,sourceName,eventType,src,courseCode,kch})=>({eventId,calendarId,title,titleEn,startTime,endTime,allDay,location,locationEn,calendarName,sourceName,eventType,src,courseCode,kch}));
    const file=new Blob([JSON.stringify({format:'sjtu-calendar-week-1',first,rows})],{type:'application/json'});
    const a=document.createElement('a');a.download='交我办日程-'+first+'.json';a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }catch(e){alert(e.message||'无法读取交大日历');}
})();
