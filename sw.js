// No caching of pages, Firebase responses, passwords, or personal data.
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
 let p={};try{p=e.data?.json()||{};}catch{}
 const title=typeof p.title==='string'?p.title.slice(0,80):'WaseCal131';
 const body=typeof p.body==='string'?p.body.slice(0,160):'アプリで予定を確認してください。';
 const tag=typeof p.tag==='string'?p.tag.slice(0,64):'calendar-reminder';
 e.waitUntil(self.registration.showNotification(title,{body,tag,icon:new URL('icon-192.png',self.registration.scope).href}));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const url=new URL('index.html',self.registration.scope).href;
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=windows.find(c=>c.url.startsWith(self.registration.scope));
  if(existing){await existing.focus();return;}
  await self.clients.openWindow(url);
 })());
});
