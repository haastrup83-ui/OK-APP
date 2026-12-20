/* OK Klubben Web Push – no fetch caching; existing updates remain unchanged. */
const validBoardPost=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(id);
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
 let p={};try{p=e.data?.json()||{}}catch{}
 const title=typeof p.title==='string'?p.title:'Oddset Klubben';
 const body=typeof p.body==='string'?p.body:'Der er en ny besked i klubben.';
 e.waitUntil((async()=>{
  await self.registration.showNotification(title,{body,icon:'./oddset-touch-icon-180.png',badge:'./oddset-touch-icon-180.png',tag:'ok-event-'+(p.id||Date.now()),data:{id:p.id||0,post_id:p.kind==='board'&&validBoardPost(p.post_id)?p.post_id:null},renotify:false});
  if(typeof self.navigator?.setAppBadge==='function'&&Number.isFinite(Number(p.count)))try{await self.navigator.setAppBadge(Number(p.count))}catch{}
  for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true}))client.postMessage({type:'OK_PUSH_RECEIVED'});
 })());
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const postId=e.notification.data?.post_id;const url=new URL('./?ok_messages=1',self.registration.scope);if(validBoardPost(postId))url.searchParams.set('ok_board_post',postId);
  for(const c of await self.clients.matchAll({type:'window',includeUncontrolled:true})){
   if(c.url.startsWith(self.registration.scope)){await c.focus();c.postMessage({type:'OK_PUSH_OPEN',post_id:validBoardPost(postId)?postId:null});return;}
  }
  await self.clients.openWindow(url.href);
 })());
});