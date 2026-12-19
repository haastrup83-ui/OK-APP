import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import webpush from 'npm:web-push@3.6.7';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
const ORIGIN='https://haastrup83-ui.github.io';
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'content-type,apikey,authorization,x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
const keys=['bank','leader','round','winner','season','poll'];
const themes:Record<string,string>={liverpool:'The Kop',brondby:'Sydsiden',barcelona:'Camp Nou',realmadrid:'Bernabéu',manunited:'Old Trafford',arsenal:'Emirates',fck:'Parken',mancity:'Etihad',betis:'Sevilla',fiorentina:'Firenze',bayern:'Allianz Arena',dortmund:'Den Gule Mur',christmas:'Nisseværkstedet',standard:'Klubhuset'};
const reply=(obj:unknown,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...cors,'Content-Type':'application/json'}});
const hash=async(t:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const randomToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,'0')).join('');
const validUUID=(x:unknown)=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function validSub(s:any){
 try{
  if(!s||typeof s.endpoint!=='string'||s.endpoint.length>1500)return false;
  const u=new URL(s.endpoint);
  const allowed=['fcm.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','web.push.apple.com'];
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||!(allowed.includes(u.hostname)||u.hostname.endsWith('.push.apple.com')||u.hostname.endsWith('.notify.windows.com')))return false;
  return typeof s.keys?.p256dh==='string'&&/^[A-Za-z0-9_-]{80,100}$/.test(s.keys.p256dh)&&typeof s.keys.auth==='string'&&/^[A-Za-z0-9_-]{20,30}$/.test(s.keys.auth);
 }catch{return false}
}
const variations:Record<string,string[]>={
 bank:['{name} har banket {amount} i runde {round}. {club} har indkaldt til pressemøde.','{name} har registreret {amount} i runde {round}. Kommentatoren på {club} har fundet mikrofonen.','Ny registrering: {name}, {amount}. {club} har åbnet klubavisen.','{name} har banket {amount}. {club} har noget nyt at snakke om.','{name} · runde {round} · {amount} banket. Kameraerne på {club} er klar.','{name} har registreret {amount}. Ekspertpanelet har allerede en teori.','{name} har banket {amount}. Sportsstudiet på {club} har fået en ekstra overskrift.','{name} har banket {amount} i runde {round}. Bogholderen har åbnet den store bog.','{name} har registreret {amount}. Klubavisen får en ny linje.','{name} har banket {amount}. {club} har nyt til resultattavlen.'],
 leader:['{name} har overtaget førstepladsen. Kronen er på lånt tid.','{name} fører nu sæsonen. {club} har fundet den gamle trone frem.','Tronskifte: {name} er øverst. Kommentatoren har rettet sin grafik.','{name} er ny fører. Ekspertpanelet mødes igen.','{name} ligger nu øverst. {club} har reserveret forsiden.'],
 round:['{name} har afsluttet runde {round}. Pressekonferencen er aflyst.','Runde {round} er lukket for {name}. Referatet ligger klar.','{name} har lukket runde {round}. Kommentatoren tager kaffepause.','{name} har gjort runde {round} færdig. {club} har noteret det.','Runde {round} er afsluttet af {name}. Klubarkivet er opdateret.'],
 winner:['{name} vinder runde {round} med {amount}. Pokalen er stadig virtuel.','Rundens vinder(e): {name}. Runde {round} endte med {amount}.','Runde {round} er afgjort: {name} · {amount}. Klubavisen er på vej.','{name} står øverst i runde {round}. Beløbet er {amount}.','Runde {round}: {name} vinder med {amount}. Ekspertpanelet kan holde fri.'],
 poll:['Sæson {season}: forhåndsrangeringen er klar. Eksperterne har talt!','Alle stemmer i sæson {season} er talt. Nu starter klubdebatten.','Sæson {season}: spådommene er klar. Find dommerhatten frem.','Afstemningen i sæson {season} er afgjort. Hvem fik eksperternes stemmer?','Sæson {season}: stemmeboksen er lukket. Se klubbens forhåndsrangering.'],
 start:['Sæson {season} er oprettet. Klubavisen har et nyt kapitel.','Velkommen til sæson {season}. Kalenderen er klar.','Sæson {season} er startet. Ekspertpanelet har fundet mikrofonerne frem.','Nyt kapitel: sæson {season}. Hall of Fame har gjort plads.','Sæson {season} er åben. Klubhistorikeren har åbnet en ny side.'],
 end:['Sæson {season} er afsluttet. Mesterskab: {name}.','Sæson {season} er i historiebogen. Tillykke til {name}!','Kronen for sæson {season} går til {name}.','{name} er nu registreret som mester for sæson {season}.','Sæson {season} er afgjort. Klubavisen hylder {name}.']
};
const titles:Record<string,string[]>={bank:['💰 Ny bankning','🎙️ Nyt fra klubhuset','📋 Rundens registrering'],leader:['👑 Ny fører','🎙️ Tronskifte'],round:['🏁 Runde afsluttet','📋 Fyraften'],winner:['🏆 Rundevinder','🎙️ Runde afgjort'],poll:['🗳️ Eksperterne har talt','📋 Afstemning afgjort'],start:['📣 Ny sæson','📅 Sæsonstart'],end:['🏆 Sæsonen er afgjort','👑 Mesterskab']};
type MessageTemplates=Record<string,string>;
async function loadMessageTemplates():Promise<MessageTemplates>{
 const {data,error}=await db.from('ok_message_templates').select('key,body').eq('kind','push');
 if(error){console.error('Message templates unavailable',error.code);return {}}
 return Object.fromEntries((data||[]).map(r=>[r.key,r.body]));
}
const messageText=(templates:MessageTemplates,key:string,fallback:string)=>templates[key]||fallback;
function format(e:any,templates:MessageTemplates={}){
 const p=e.payload||{};
 const kind=e.kind==='poll'&&p.action==='start'?'poll_start':e.kind==='poll'&&p.action==='reminder'?'poll_reminder': e.kind==='season'?(p.action==='start'?'start':'end'):e.kind==='leader'&&p.action==='overtake'?'overtake':e.kind;
 const chosenTheme=themes[p.theme]?p.theme:'standard',club=messageText(templates,'push.club.'+chosenTheme,themes[chosenTheme]||themes.standard);
 const data:Record<string,string>={name:String(p.name||'Klubben').slice(0,120),amount:Number(p.amount||0).toLocaleString('da-DK',{maximumFractionDigits:2})+' kr.',round:String(p.round||'—'),season:String(p.season||'—'),club,passed:String(p.passed||'').slice(0,200),rank:String(p.rank??'—'),previous:String(p.previous_rank??'—')};
 const interpolate=(text:string)=>text.replace(/\{(\w+)\}/g,(_,k)=>data[k]||'—');
 const overtake=['{name} har overhalet {passed} og ligger nu nr. {rank}. VAR har godkendt placeringen!','{name} rykker fra nr. {previous} til nr. {rank} og passerer {passed}. {club} er på den anden ende!','{name} suser forbi {passed} og indtager {rank}. pladsen. Kommentatoren har travlt!'];
 const choices=kind==='poll_start'?['Sæson {season} er startet! Giv dit bud på klubbens rangering i appen.']:kind==='poll_reminder'?['Sæson {season} er i gang. Husk at rangere dine klubkammerater, så vi kan offentliggøre favoritterne.']:kind==='overtake'?overtake:variations[kind]||['Der er nyt i klubben.'];
 const titlePool=kind==='poll_start'?['⭐ Ny sæson – giv din rangering']:kind==='poll_reminder'?['⭐ Husk din rangering']:kind==='overtake'?['👑 Ny fører','🚀 Overhaling i stillingen']:titles[kind]||['Oddset Klubben'];
 const bodyIndex=Number(e.id)%choices.length,titleIndex=kind==='overtake'?(Number(p.rank)===1?0:1):Number(e.id)%titlePool.length;
 return {id:e.id,kind:e.kind,title:interpolate(messageText(templates,'push.title.'+kind+'.'+titleIndex,titlePool[titleIndex])),body:interpolate(messageText(templates,'push.body.'+kind+'.'+bodyIndex,choices[bodyIndex])),created_at:e.created_at,season_id:e.season_id};
}
async function config(){const {data,error}=await db.from('ok_push_config').select('*').eq('id',true).single();if(error)throw error;return data;}
async function device(token:unknown){if(typeof token!=='string'||!/^([0-9a-f]{64})$/.test(token))return null;const {data}=await db.from('ok_push_devices').select('*').eq('token_hash',await hash(token)).maybeSingle();return data;}
function options(s:any){return Object.fromEntries(keys.map(k=>[k,s?.[k]!==false]));}
function theme(t:any){return typeof t==='string'&&Object.hasOwn(themes,t)?t:'standard'}
const visible=(e:any,d:any)=>(!Array.isArray(e.payload?.recipients)||e.payload.recipients.includes(d.member_id))&&!(e.actor_id===d.member_id&&['bank','round'].includes(e.kind));
async function history(d:any,templates?:MessageTemplates){
 templates=templates??await loadMessageTemplates();
 const {data,error}=await db.from('ok_push_events').select('*').order('id',{ascending:false}).limit(100);
 if(error)throw error;
 const list=(data||[]).filter(e=>visible(e,d));
 return {events:list.slice(0,50).map(e=>format(e,templates)),unread:list.filter(e=>Number(e.id)>Number(d.last_read_id)).length,latest:list[0]?.id||0};
}
// Runs only from the existing secret-authenticated scheduled dispatcher.
async function enqueueFavoriteEvents(){
 const {data:seasons,error}=await db.from('seasons').select('id,season_number,start_date,end_date,created_at').eq('active',true).eq('favorites_enabled',true);
 if(error)throw error;
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'}).format(new Date());
 for(const season of seasons||[]){
  const [sm,bv]=await Promise.all([
   db.from('season_members').select('member_id').eq('season_id',season.id),
   db.from('season_favorite_ballots').select('voter_id,ranked_members').eq('season_id',season.id)
  ]);
  if(sm.error||bv.error)throw sm.error||bv.error;
  const ids=[...new Set((sm.data||[]).map(r=>String(r.member_id)))];
  if(ids.length<2)continue;
  const voted=new Set((bv.data||[]).filter(b=>ids.includes(b.voter_id)&&Array.isArray(b.ranked_members)&&b.ranked_members.length===ids.length-1&&new Set(b.ranked_members).size===ids.length-1&&b.ranked_members.every((id:string)=>id!==b.voter_id&&ids.includes(id))).map(b=>b.voter_id));
  const pending=ids.filter(id=>!voted.has(id));
  const createdDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'}).format(new Date(season.created_at));
  const day=86400000,age=Math.floor((Date.parse(today)-Math.max(Date.parse(season.start_date||createdDay),Date.parse(createdDay)))/day);
  const reminder=pending.length>0;
  if(reminder&&(age<0||!Number.isFinite(age)||(season.end_date&&season.end_date<today)))continue;
  const invite=reminder&&age<2;
  const key=invite?'poll-start:'+season.id:reminder?'poll-reminder:'+season.id+':'+Math.floor((age-2)/7):'poll:'+season.id;
  const recipients=reminder?pending:ids;
  const payload={action:invite?'start':reminder?'reminder':'complete',season:season.season_number,recipients};
  const up=await db.from('ok_push_events').upsert({event_key:key,kind:'poll',season_id:season.id,payload},{onConflict:'event_key',ignoreDuplicates:true});
  if(up.error)throw up.error;
  const event=await db.from('ok_push_events').select('id,created_at,payload').eq('event_key',key).single();
  if(event.error)throw event.error;
  // Do not notify new registrants retroactively; retry queue insertion safely.
  if(Date.now()-Date.parse(event.data.created_at)>86400000)continue;
  const targets=Array.isArray(event.data.payload?.recipients)?event.data.payload.recipients.filter((id:string)=>recipients.includes(id)):recipients;
  if(!targets.length)continue;
  const devices=await db.from('ok_push_devices').select('id').in('member_id',targets).eq('enabled',true).not('endpoint','is',null).lte('registered_at',event.data.created_at);
  if(devices.error)throw devices.error;
  if(devices.data?.length){
   const queue=await db.from('ok_push_deliveries').upsert(devices.data.map(d=>({event_id:event.data.id,device_id:d.id})),{onConflict:'event_id,device_id',ignoreDuplicates:true});
   if(queue.error)throw queue.error;
  }
 }
}
async function dispatch(c:any){
 try{await enqueueFavoriteEvents()}catch(e){console.error('Favorite event generation failed',e?.code||'unknown')}
 webpush.setVapidDetails('mailto:haastrup83@gmail.com',c.vapid_public,c.vapid_private);
 const {data:jobs,error}=await db.rpc('ok_push_claim');if(error)throw error;
 const templates=await loadMessageTemplates();
 for(const j of jobs||[]){
  const setStatus=async(status:string)=>{await db.from('ok_push_deliveries').update({status}).eq('event_id',j.event_id).eq('device_id',j.device_id)};
  try{
   const [{data:d},{data:e}]=await Promise.all([db.from('ok_push_devices').select('*').eq('id',j.device_id).single(),db.from('ok_push_events').select('*').eq('id',j.event_id).single()]);
   if(!d||!e||!d.enabled||d.settings?.[e.kind]===false||!validSub(d.subscription)||!visible(e,d)){await setStatus('skipped');continue}
   if(e.kind==='poll'&&['start','reminder'].includes(e.payload?.action)){const {data:vote,error:voteError}=await db.from('season_favorite_ballots').select('voter_id').eq('season_id',e.season_id).eq('voter_id',d.member_id).maybeSingle();if(voteError)throw voteError;if(vote){await setStatus('skipped');continue}}
   const h=await history(d,templates);
   await webpush.sendNotification(d.subscription,JSON.stringify({...format(e,templates),count:h.unread}),{TTL:3600,timeout:5000,urgency:'high'});
   await setStatus('sent');
  }catch(err:any){
   const code=Number(err?.statusCode);
   console.error('Event push failed',j.event_id,Number.isFinite(code)?code:'unknown');
   if(code===404||code===410){await db.from('ok_push_devices').update({subscription:null,endpoint:null}).eq('id',j.device_id);await setStatus('expired')}
   else if(code>=400&&code<500&&code!==429){await setStatus('failed')}
   else await setStatus(j.attempts>=3?'failed':'sending');
  }
 }
 return {processed:jobs?.length||0};
}
Deno.serve(async(req)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 try{
  if(Number(req.headers.get('content-length')||0)>16000)return reply({error:'For stor anmodning'},413);
  const raw=await req.text();if(raw.length>16000)return reply({error:'For stor anmodning'},413);
  const b=JSON.parse(raw);
  if(b.action==='dispatch'){const c=await config();if(req.headers.get('x-ok-dispatch')!==c.dispatch_secret)return reply({error:'Unauthorized'},401);return reply(await dispatch(c))}
  if(req.headers.get('origin')!==ORIGIN)return reply({error:'Origin not allowed'},403);
  if(b.action==='key'){const c=await config();return reply({key:c.vapid_public})}
  if(b.action==='register'){
   if(!validUUID(b.member_id))return reply({error:'Bruger eller login er forkert.'},401);
   const authToken=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'');
   if(!authToken)return reply({error:'Log ind igen.'},401);
   const {data:authData,error:authError}=await db.auth.getUser(authToken);
   if(authError||authData?.user?.app_metadata?.ok_club_member_id!==b.member_id)return reply({error:'Bruger eller login er forkert.'},401);
   const {data:m}=await db.from('members').select('id,active').eq('id',b.member_id).maybeSingle();
   if(!m?.active)return reply({error:'Brugeren er inaktiv.'},403);
   const {count}=await db.from('ok_push_devices').select('id',{head:true,count:'exact'}).eq('member_id',m.id);
   if((count||0)>=15)return reply({error:'Der er for mange registrerede enheder. Kontakt formanden.'},429);
   const enabled=b.enabled!==false,settings=options(b.settings);
   const token=randomToken(),{data:last}=await db.from('ok_push_events').select('id').order('id',{ascending:false}).limit(1).maybeSingle();
   const {error}=await db.from('ok_push_devices').insert({token_hash:await hash(token),member_id:m.id,theme:theme(b.theme),last_read_id:last?.id||0,enabled,settings});
   if(error)throw error;return reply({token,settings,enabled});
  }
  const d=await device(b.token);if(!d)return reply({error:'Enheden skal registreres igen.'},401);
  const {data:m}=await db.from('members').select('active,nickname,full_name').eq('id',d.member_id).maybeSingle();if(!m?.active)return reply({error:'Brugeren er inaktiv.'},403);
  if(b.action==='test'){
   if(!d.enabled||!validSub(d.subscription))return reply({error:'Aktivér push på denne enhed først.'},409);
   const now=new Date(), cutoff=new Date(now.getTime()-30000).toISOString();
   const {data:claim,error:claimError}=await db.from('ok_push_devices').update({last_test_at:now.toISOString()}).eq('id',d.id).eq('enabled',true).or('last_test_at.is.null,last_test_at.lt.'+cutoff).select('id').maybeSingle();
   if(claimError)throw claimError;
   if(!claim)return reply({error:'Vent 30 sekunder mellem testbeskeder.'},429);
   await new Promise(resolve=>setTimeout(resolve,5000));
   const {data:latest}=await db.from('ok_push_devices').select('enabled,subscription,endpoint').eq('id',d.id).eq('token_hash',d.token_hash).maybeSingle();
   if(!latest?.enabled||!validSub(latest.subscription)||latest.endpoint!==d.endpoint)return reply({error:'Pushforbindelsen er ændret. Prøv at genforbinde.'},409);
   const c=await config();
   webpush.setVapidDetails('mailto:haastrup83@gmail.com',c.vapid_public,c.vapid_private);
   const name=String(m.nickname||m.full_name||'Klubmedlem').slice(0,40);
   try{
    const templates=await loadMessageTemplates();
    const formatTest=(t:string)=>t.replace(/\{(\w+)\}/g,(_,k)=>k==='name'?name:'—');
    await webpush.sendNotification(latest.subscription,JSON.stringify({id:'test-'+crypto.randomUUID(),kind:'test',title:formatTest(messageText(templates,'push.title.test.0','⚽ Direkte fra klubhuset')),body:formatTest(messageText(templates,'push.body.test.0','{name}, VAR har tjekket forbindelsen. Din testbesked er nået frem! 🔔'))}),{TTL:60,timeout:5000,urgency:'high'});
   }catch(err:any){
    const code=Number(err?.statusCode);
    if(code===404||code===410){await db.from('ok_push_devices').update({subscription:null,endpoint:null}).eq('id',d.id).eq('endpoint',latest.endpoint);return reply({error:'Pushforbindelsen er udløbet. Tryk på Tillad push på telefonen igen.'},410)}
    console.error('Test push failed',Number.isFinite(code)?code:'unknown');
    return reply({error:'Push-tjenesten kunne ikke levere testen. Prøv igen eller genforbind.'},502);
   }
   return reply({ok:true});
  }
  if(b.action==='history')return reply({...await history(d),settings:options(d.settings),enabled:d.enabled,subscribed:!!d.subscription});
  if(b.action==='settings'){
   const patch:any={theme:theme(b.theme),updated_at:new Date().toISOString()};
   if(b.settings&&typeof b.settings==='object')patch.settings=options(b.settings);
   if(typeof b.enabled==='boolean')patch.enabled=b.enabled;
   if(b.subscription!==undefined){
    if(b.subscription===null){patch.subscription=null;patch.endpoint=null}
    else if(!validSub(b.subscription))return reply({error:'Push-tjenesten understøttes ikke.'},400);
    else {patch.subscription=b.subscription;patch.endpoint=b.subscription.endpoint}
   }
   const {error}=await db.from('ok_push_devices').update(patch).eq('id',d.id);if(error){if(error.code==='23505')return reply({error:'Denne pushforbindelse er allerede registreret. Afmeld den først.'},409);throw error}
   return reply({ok:true});
  }
  if(b.action==='read'){
   const h=await history(d);
   const {error}=await db.from('ok_push_devices').update({last_read_id:Math.max(Number(d.last_read_id||0),Number(h.latest))}).eq('id',d.id);if(error)throw error;return reply({ok:true});
  }
  if(b.action==='logout'){
   const {error}=await db.from('ok_push_devices').update({enabled:false,subscription:null,endpoint:null}).eq('id',d.id);if(error)throw error;return reply({ok:true});
  }
  return reply({error:'Ukendt handling'},400);
 }catch(e){console.error('ok-push failed',e?.code||e?.name||'error');return reply({error:'Beskedtjenesten er midlertidigt utilgængelig.'},500)}
});
