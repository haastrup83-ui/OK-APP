(() => {
 const $=id=>document.getElementById(id);
 const types={bank:'Bankninger',leader:'Overhalinger og ny fører',round:'Afsluttede runder',winner:'Rundevindere',season:'Sæsonstart og -afslutning',poll:'Afstemningsresultater',board:'Opslagstavlen',calendar:'Arrangementer'};
 const defaultSettings=()=>Object.fromEntries(Object.keys(types).map(k=>[k,true]));
 let state={settings:defaultSettings(),enabled:true,subscribed:false,events:[],unread:0}, busy=false, loading=false, registration=null, activeMember='', syncedEndpoint='', syncing=null, loggingOut=false;
 const tokenKey=id=>'oddset_push_token:'+id;
 const prefsKey=id=>'oddset_push_prefs:'+id;
 const readPrefs=id=>{try{return JSON.parse(localStorage.getItem(prefsKey(id))||'null')}catch{return null}};
 const rememberPrefs=(id,value)=>{if(id)try{localStorage.setItem(prefsKey(id),JSON.stringify({enabled:value.enabled!==false,settings:{...defaultSettings(),...value.settings}}))}catch{}};
 const who=()=>String(currentPerson()?.id||'');
 const validCalendarEvent=id=>typeof id==='string'&&/^\d{4}-(weekendtur|julefrokost)$/.test(id);
 const validBoardPost=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(id);
 const validView=view=>view==='ranking'||view==='standings';
 const validSeason=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
 const getToken=(id=who())=>id?localStorage.getItem(tokenKey(id))||'':'';
 const status=t=>{$('okPushStatus').textContent=t};
 const supports=()=>('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window);
 const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 const ios=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const theme=()=>resolveTheme(currentThemeMode());
 const open=()=>$('okPushOverlay').classList.contains('open');
 async function api(action,data={},token=getToken()){
  const headers={'Content-Type':'application/json','apikey':SUPABASE_PUBLISHABLE_KEY};if(action==='register'){const session=(await supabaseClient.auth.getSession()).data?.session;if(!session)throw new Error('Log ind først.');headers.Authorization='Bearer '+session.access_token;}
  const response=await fetch(SUPABASE_URL+'/functions/v1/ok-push',{method:'POST',headers,body:JSON.stringify({action,...(token?{token}:{}),...data}),signal:AbortSignal.timeout?AbortSignal.timeout(15000):undefined});
  const result=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(result.error||'Beskedtjenesten kunne ikke svare.');error.status=response.status;throw error}return result;
 }
 function updateBadge(count){
  const n=Math.max(0,Number(count)||0);$('okPushCount').hidden=n===0;$('okPushCount').textContent=n>99?'99+':String(n);
  $('okPushBell').setAttribute('aria-label',n?'Klubbeskeder, '+n+' ulæste':'Klubbeskeder');
  if(typeof navigator.setAppBadge==='function'){(n?navigator.setAppBadge(n):navigator.clearAppBadge?.())?.catch?.(()=>{});}
 }
 function render(){
  const member=who(), token=getToken(member);
  $('okPushBell').style.display=member?'inline-flex':'none';
  $('okPushAuth').hidden=!!token||!member;
  $('okPushControls').hidden=!token;
  $('okPushRead').disabled=!token||!state.unread;
  $('okPushEnabled').checked=state.enabled!==false;
  $('okPushEnabled').disabled=busy;
  for(const el of $('okPushTypes').querySelectorAll('input')){el.checked=state.settings[el.dataset.kind]!==false;el.disabled=busy||!state.enabled}
  $('okPushRegister').disabled=busy;
  const allow=$('okPushAllow');allow.disabled=busy||!state.enabled||!supports()||(ios()&&!standalone());
  allow.textContent=state.subscribed&&supports()&&Notification.permission==='granted'?'Push er tilsluttet · genforbind':'Tillad push på telefonen';
  $('okPushTest').disabled=busy||!token||!state.enabled||!state.subscribed||!supports()||(ios()&&!standalone())||(supports()&&Notification.permission!=='granted');
  updateBadge(token?state.unread:0);
  const feed=$('okPushFeed');feed.replaceChildren();
  if(!token||!state.events.length){const p=document.createElement('div');p.className='sub';p.textContent=token?'Ingen beskeder endnu.':'Tilknyt denne enhed for at se klubbeskeder.';feed.append(p)}
  else for(const event of state.events){
   const item=document.createElement('article'),title=document.createElement('strong'),body=document.createElement('p'),time=document.createElement('time');
   title.textContent=event.title||'Klubbesked';body.textContent=event.body||'';const date=new Date(event.created_at);time.textContent=Number.isNaN(date.getTime())?'':date.toLocaleString('da-DK',{dateStyle:'short',timeStyle:'short'});
   const calendar=event.kind==='calendar'&&validCalendarEvent(event.calendar_event_id),board=event.kind==='board'&&validBoardPost(event.post_id),view=event.kind==='poll'?'ranking':event.kind==='leader'?'standings':null;
   if(calendar||board||view){
    const link=document.createElement('button');link.type='button';link.className='okPushPostLink';link.setAttribute('aria-label',(event.title||'Klubbesked')+' – '+(calendar?'åbn arrangement':board?'åbn opslag':view==='ranking'?'åbn rangering':'se stillingen'));
    const arrow=document.createElement('span');arrow.className='okPushPostArrow';arrow.textContent='›';arrow.setAttribute('aria-hidden','true');
    link.append(title,body,time,arrow);link.addEventListener('click',()=>calendar?requestCalendarEvent(event.calendar_event_id):board?requestBoardPost(event.post_id):requestSeasonView(view,event.season_id));item.append(link);
   }else item.append(title,body,time);
   feed.append(item);
  }
 }
 function showStatus(){
  if(!who())return status('Log ind for at læse beskeder.');
  if(!getToken())return status('Notifikationer er som standard slået til. Tilknyt denne enhed til din sikre konto.');
  if(!state.enabled)return status('Push er slået fra på denne enhed. Du kan stadig læse beskeder her.');
  if(ios()&&!standalone())return status('På iPhone: Åbn appen i Safari, vælg Del → Føj til hjemmeskærm, og åbn den derfra.');
  if(!supports())return status('Denne browser understøtter ikke push. Klubbeskeder vises stadig her.');
  if(Notification.permission==='denied')return status('Push er blokeret. Tillad notifikationer i telefonens eller browserens indstillinger.');
  if(state.subscribed&&Notification.permission==='granted')return status('Push er aktiv på denne enhed.');
  status('Tryk Tillad push på telefonen for at modtage beskeder, også når appen er lukket.');
 }
 async function refresh(){
  const id=who(), token=getToken(id);
  if(id!==activeMember){$('okPushTestFeedback').textContent='';activeMember=id;syncedEndpoint='';state={settings:defaultSettings(),enabled:true,subscribed:false,events:[],unread:0};render()}
  if(!id||!token){showStatus();return}
  if(loading||busy||loggingOut)return;loading=true;
  try{
   const data=await api('history',{},token);
   if(who()!==id||getToken(id)!==token)return;
   state={...state,...data,settings:{...defaultSettings(),...data.settings}};rememberPrefs(id,state);render();showStatus();
   if(state.enabled&&supports()&&!(ios()&&!standalone())&&Notification.permission==='granted')await restorePush(id,token);
  }catch(e){if(who()!==id)return;if(e.status===401){localStorage.removeItem(tokenKey(id));state={settings:defaultSettings(),enabled:true,subscribed:false,events:[],unread:0};render();showStatus()}else status(e.message)}
  finally{loading=false}
 }
 async function register(){
  const id=who();if(!id||busy||loggingOut)return;if(getToken(id)){await refresh();return}const prior=readPrefs(id);busy=true;render();status('Tilknytter enheden…');
  try{const data=await api('register',{member_id:id,theme:theme(),...(prior?{enabled:prior.enabled!==false,settings:prior.settings}:{})},'');if(id!==who()||loggingOut){await api('logout',{},data.token).catch(()=>{});return}localStorage.setItem(tokenKey(id),data.token);state={...state,settings:data.settings,enabled:data.enabled};rememberPrefs(id,state);$('okPushPin').value='';}
  catch(e){status(e.message);return}
  finally{busy=false;render()}
  await refresh();
 }
 async function worker(){
  if(!supports())throw new Error('Push understøttes ikke på denne enhed.');
  if(!registration)registration=navigator.serviceWorker.register('./sw.js',{scope:'./'}).then(()=>Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Push kunne ikke starte. Genåbn appen og prøv igen.')),10000))])).catch(e=>{registration=null;throw e});
  return registration;
 }
 function vapid(key){const b=atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-key.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0))}
 async function restorePush(id,token){
  if(syncing)return syncing;
  if(loggingOut||busy||!state.enabled||who()!==id||getToken(id)!==token||!supports()||Notification.permission!=='granted')return;
  const stillCurrent=()=>!loggingOut&&who()===id&&getToken(id)===token&&state.enabled&&Notification.permission==='granted';
  syncing=(async()=>{
   try{
    const reg=await worker();
    if(!stillCurrent())return;
    let subscription=await reg.pushManager.getSubscription();
    if(!stillCurrent())return;
    // If the server revoked a previously synced subscription, renew the browser endpoint.
    if(subscription&&!state.subscribed&&syncedEndpoint===subscription.endpoint){await subscription.unsubscribe();subscription=null;syncedEndpoint=''}
    if(!subscription){
     const key=(await api('key',{},'')).key;
     if(!stillCurrent())return;
     subscription=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:vapid(key)});
    }
    if(!stillCurrent())return;
    if(!state.subscribed||syncedEndpoint!==subscription.endpoint){
     await api('settings',{subscription:subscription.toJSON(),theme:theme()},token);
     if(!stillCurrent())return;
     syncedEndpoint=subscription.endpoint;state.subscribed=true;render();showStatus();
    }
   }catch(e){if(stillCurrent()){state.subscribed=false;render();status('Push kunne ikke genforbindes automatisk. Tryk Tillad push på telefonen.');}}
  })();
  try{await syncing}finally{syncing=null}
 }
 async function allow(){
  if(!getToken()||busy||loggingOut)return;
  if(!supports()||(ios()&&!standalone()))return showStatus();
  busy=true;render();const id=who(),token=getToken();
  try{
   const permission=await Notification.requestPermission();
   if(permission!=='granted')throw new Error(permission==='denied'?'Notifikationer er blokeret i indstillingerne.':'Du kan give tilladelse senere.');
   const reg=await worker(), key=(await api('key',{},'')).key;
   let subscription=await reg.pushManager.getSubscription();
   if(!subscription)subscription=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:vapid(key)});
   if(who()!==id||getToken()!==token||loggingOut){await subscription.unsubscribe();return}
   await api('settings',{subscription:subscription.toJSON(),enabled:true,theme:theme()},token);
   state.enabled=true;state.subscribed=true;syncedEndpoint=subscription.endpoint;rememberPrefs(id,state);showStatus();
  }catch(e){status(e.message)}
  finally{busy=false;render()}
 }
 async function testPush(){
  if($('okPushTest').disabled||busy)return;
  const id=who(),token=getToken();if(!id||!token)return;
  const feedback=$('okPushTestFeedback');
  busy=true;render();feedback.textContent='Sender om 5 sekunder … du kan låse skærmen nu.';
  try{
   await api('test',{},token);
   if(who()===id&&getToken()===token)feedback.textContent='Test sendt til din enhed. Tjek dine notifikationer.';
  }catch(e){if(who()===id&&getToken()===token){feedback.textContent=e.message||'Test kunne ikke sendes.';if(e.status===410){state.subscribed=false;showStatus();}}}
  finally{busy=false;render()}
 }
 async function save(patch){
  if(!getToken()||busy||loggingOut)return;busy=true;render();
  try{await api('settings',{...patch,theme:theme()});state={...state,...patch};rememberPrefs(who(),state);showStatus()}
  catch(e){status(e.message)}
  finally{busy=false;render()}
  if(patch.enabled===true)await refresh();
 }
 async function read(){
  if(!getToken()||busy)return;
  try{await api('read');state.unread=0;render()}catch(e){status(e.message)}
 }
 async function logout(){
  const id=who();loggingOut=true;
  if(syncing)await syncing.catch(()=>{});
  while(busy)await new Promise(resolve=>setTimeout(resolve,30));
  const token=getToken(id);
  if(token)try{await api('logout',{},token)}catch(e){console.warn('Kunne ikke afmelde på serveren',e)}
  try{if(supports()){const reg=await navigator.serviceWorker.getRegistration('./');const s=await reg?.pushManager.getSubscription();if(s)await s.unsubscribe()}}catch(e){console.warn('Kunne ikke afmelde browserpush',e)}
  localStorage.removeItem(tokenKey(id));state={settings:defaultSettings(),enabled:true,subscribed:false,events:[],unread:0};activeMember='';syncedEndpoint='';loggingOut=false;render();updateBadge(0);
 }
 function show(){if(!who()){overlays.login.classList.add('open');return}$('okPushOverlay').classList.add('open');render();showStatus();refresh()}
 for(const [kind,label] of Object.entries(types)){
  const row=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input');name.textContent=label;input.type='checkbox';input.dataset.kind=kind;input.checked=true;
  input.addEventListener('change',()=>save({settings:{...state.settings,[kind]:input.checked}}));row.append(name,input);$('okPushTypes').append(row);
 }
 $('okPushBell').addEventListener('click',show);
 $('okPushClose').addEventListener('click',()=>$('okPushOverlay').classList.remove('open'));
 $('okPushOverlay').addEventListener('click',e=>{if(e.target===$('okPushOverlay'))$('okPushOverlay').classList.remove('open')});
 $('okPushRegister').addEventListener('click',()=>register());
 $('okPushPin').addEventListener('keydown',e=>{if(e.key==='Enter')register()});
 $('okPushAllow').addEventListener('click',allow);
 $('okPushTest').addEventListener('click',testPush);
 $('okPushEnabled').addEventListener('change',e=>save({enabled:e.target.checked}));
 $('okPushRead').addEventListener('click',read);
 $('profileTheme')?.addEventListener('change',()=>{if(getToken())api('settings',{theme:theme()}).catch(()=>{})});
 function requestCalendarEvent(eventId){
  if(!validCalendarEvent(eventId)){show();return}
  const url=new URL(location.href);for(const key of ['ok_board_post','ok_view','ok_season'])url.searchParams.delete(key);url.searchParams.set('ok_calendar_event',eventId);url.searchParams.set('ok_messages','1');history.replaceState(null,'',url);
  if(!who()){overlays.login.classList.add('open');return}
  tryOpen();
 }
 function requestBoardPost(postId){
  if(!validBoardPost(postId)){show();return}
  const url=new URL(location.href);url.searchParams.delete('ok_calendar_event');url.searchParams.delete('ok_view');url.searchParams.delete('ok_season');url.searchParams.set('ok_board_post',postId);url.searchParams.set('ok_messages','1');history.replaceState(null,'',url);
  if(!who()){overlays.login.classList.add('open');return}
  tryOpen();
 }
 function requestSeasonView(view,seasonId){
  if(!validView(view)){show();return}
  const url=new URL(location.href);url.searchParams.delete('ok_calendar_event');url.searchParams.delete('ok_board_post');url.searchParams.set('ok_view',view);url.searchParams.delete('ok_season');if(validSeason(seasonId))url.searchParams.set('ok_season',seasonId);url.searchParams.set('ok_messages','1');history.replaceState(null,'',url);
  if(!who()){overlays.login.classList.add('open');return}
  tryOpen();
 }
 function tryOpen(){
  if(!who()||!dbReady)return;
  const url=new URL(location.href),calendarEvent=url.searchParams.get('ok_calendar_event'),postId=url.searchParams.get('ok_board_post'),view=url.searchParams.get('ok_view'),seasonId=url.searchParams.get('ok_season');
  const clear=()=>{for(const key of ['ok_calendar_event','ok_board_post','ok_messages','ok_view','ok_season'])url.searchParams.delete(key);history.replaceState(null,'',url)};
  if(validCalendarEvent(calendarEvent)&&typeof window.openCalendarEventFromNotification==='function'){
   clear();window.openCalendarEventFromNotification(calendarEvent);
  }else if(validBoardPost(postId)&&typeof window.openBoardPostFromNotification==='function'){
   clear();window.openBoardPostFromNotification(postId);
  }else if(validView(view)&&typeof window.openSeasonNotification==='function'){
   clear();window.openSeasonNotification(view,validSeason(seasonId)?seasonId:null);
  }else if(url.searchParams.has('ok_messages')||url.searchParams.has('ok_board_post')||url.searchParams.has('ok_view')||url.searchParams.has('ok_calendar_event')){
   clear();show();
  }
 }
 if(supports()){worker().catch(()=>{});navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='OK_PUSH_OPEN'){if(validCalendarEvent(e.data.calendar_event_id))requestCalendarEvent(e.data.calendar_event_id);else if(validBoardPost(e.data.post_id))requestBoardPost(e.data.post_id);else if(validView(e.data.view))requestSeasonView(e.data.view,e.data.season_id);else show()}else if(e.data?.type==='OK_PUSH_RECEIVED')refresh()})}
 window.okPush={register,logout,refresh:()=>{refresh();tryOpen()}};
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh()});
 window.addEventListener('focus',refresh);
 setInterval(()=>{if(document.visibilityState==='visible')refresh()},45000);
 render();refresh();tryOpen();
})();