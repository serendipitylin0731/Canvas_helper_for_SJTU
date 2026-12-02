'use strict';
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route=event.notification.data?.route;
  if (!/^assignment\/\d+\/\d+$/.test(route||'')) return;
  event.waitUntil((async()=>{
    const tabs=await clients.matchAll({type:'window',includeUncontrolled:true});
    const tab=tabs.find(client=>new URL(client.url).pathname==='/');
    if(tab){await tab.focus();tab.postMessage({route});}
    else await clients.openWindow('/?assignment='+encodeURIComponent(route));
  })());
});
