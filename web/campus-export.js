(async()=>{
  if(location.origin!=='https://calendar.sjtu.edu.cn'){alert('请先打开交大日历并登录。');return;}
  try{
    const now=new Date(Date.now()+8*3600000),offset=(now.getUTCDay()+6)%7;
    now.setUTCDate(now.getUTCDate()-offset);
    const first=now.toISOString().slice(0,10);now.setUTCDate(now.getUTCDate()+6);
    const last=now.toISOString().slice(0,10);
    const query=new URLSearchParams({startDate:first+' 00:00',endDate:last+' 23:59',weekly:'false',ids:''});
    const response=await fetch('/api/event/list?'+query,{credentials:'same-origin'});
    const data=await response.json();
    if(!response.ok||!data.success||!Array.isArray(data.data?.events))throw Error('请先在交大日历中完成登录。');
    const rows=data.data.events.map(({eventId,calendarId,title,titleEn,startTime,endTime,allDay,location,locationEn})=>({eventId,calendarId,title,titleEn,startTime,endTime,allDay,location,locationEn}));
    const file=new Blob([JSON.stringify({format:'sjtu-calendar-week-1',first,rows})],{type:'application/json'});
    const a=document.createElement('a');a.download='交我办日程-'+first+'.json';a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }catch(e){alert(e.message||'无法读取交大日历');}
})();
