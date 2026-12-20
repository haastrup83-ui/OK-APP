(() => {
 'use strict';
 const PUSH_NAMES={"bank":"Bankninger","overtake":"Overhalinger","leader":"Ny fører","round":"Afsluttet runde","winner":"Rundevinder","end":"Sæsonvinder","start":"Ny sæson","poll":"Forhåndsrangering","test":"Testnotifikation","clubs":"Klubnavne i push"};
 const THEME_NAMES={standard:'Standard – generelle beskeder',liverpool:'Liverpool',brondby:'Brøndby',barcelona:'FC Barcelona',realmadrid:'Real Madrid',manunited:'Manchester United',arsenal:'Arsenal',fck:'FC København',mancity:'Manchester City',betis:'Real Betis',fiorentina:'Fiorentina',bayern:'Bayern München',dortmund:'Borussia Dortmund',midtomnatten:'Midt om natten',olsenbanden:'Olsen-banden',christmas:'Jul',roles:'Særlige roller'};
 const samples={name:'Madsen',navn:'Madsen',amount:'850 kr.',round:'7',season:'4',club:'The Kop',passed:'Simon og Kristian',rank:'2',previous:'4'};
 const panels={},drafts=new Map();let rows=[],lookup=new Map(),fetching=null,busy=false,lastFetch=0,emailCache='';
 const admin=()=>!!currentPerson()?.admin;
 const element=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
 const label=(txt,field)=>{const l=element('label','',txt);l.htmlFor=field.id;return l};
 const button=(txt,cls='btn')=>{const b=element('button',cls,txt);b.type='button';return b};
 const preview=t=>t.replace(/\{(\w+)\}/g,(m,k)=>samples[k]??m);
 const changed=kind=>[...drafts.values()].filter(d=>d.kind===kind);
 const status=(p,msg,error=false)=>{p.status.textContent=msg;p.status.dataset.error=String(error)};
 function updateCounts(){
  for(const p of Object.values(panels)){
   const n=changed(p.kind).length;p.count.textContent=n?n+' ændring'+(n>1?'er':'')+' klar til at gemme':'Ingen ændringer';
   p.save.disabled=busy||!n||!admin();p.discard.disabled=busy||!n;
  }
 }
 function edit(row,value){
  let old=drafts.get(row.key)?.old??row.body;
  if(value===old)drafts.delete(row.key);else drafts.set(row.key,{key:row.key,kind:row.kind,old,body:value});
  updateCounts();
 }
 async function refresh(force=false){
  if(fetching)return fetching;if(!force&&Date.now()-lastFetch<30000&&rows.length)return rows;
  fetching=(async()=>{
   const {data,error}=await supabaseClient.from('ok_message_templates').select('key,kind,category,label,sort_order,body,default_body').order('sort_order');
   if(error)throw error;
   if(!Array.isArray(data)||!data.length)throw new Error('Beskedteksterne kunne ikke hentes.');
   const next=new Map(data.map(r=>[r.key,r.body]));
   const themeChanged=data.some(r=>r.kind==='theme'&&lookup.get(r.key)!==r.body);
   lookup=next;rows=data;lastFetch=Date.now();
   if(themeChanged){try{pepCache.clear();updateRoundPep()}catch(_){}}
   return rows;
  })();
  try{return await fetching}finally{fetching=null}
 }
 function showList(p){
  const active=p.category.value,items=rows.filter(r=>r.kind===p.kind&&r.category===active);
  p.list.replaceChildren();
  if(!items.length){p.list.append(element('div','sub','Ingen beskeder i denne kategori.'));return}
  for(const row of items){
   const wrap=element('div','okMsgRow'),head=element('div','okMsgRowHead');
   const field=element('textarea','fieldInput');field.id='okMsg_'+row.key.replaceAll('.','_');field.maxLength=row.key.startsWith('push.title.')||row.key.startsWith('push.club.')?100:500;
   field.value=drafts.get(row.key)?.body??row.body;field.rows=row.key.startsWith('push.title.')||row.key.startsWith('push.club.')?2:3;
   const title=label(p.kind==='push'&&row.category==='clubs'?(THEME_NAMES[row.label]||row.label):row.label,field);
   const reset=button('Nulstil');reset.title='Gendan oprindelig tekst';head.append(title,reset);
   const example=element('div','okMsgPreview','Eksempel: '+preview(field.value));
   const onChange=()=>{edit(row,field.value);example.textContent='Eksempel: '+preview(field.value);wrap.dataset.dirty=String(drafts.has(row.key));reset.disabled=busy||field.value===row.default_body};
   wrap.dataset.dirty=String(drafts.has(row.key));field.disabled=busy;reset.disabled=busy||field.value===row.default_body;
   field.addEventListener('input',onChange);reset.addEventListener('click',()=>{field.value=row.default_body;onChange()});
   wrap.append(head,field,example);p.list.append(wrap);
  }
  updateCounts();
 }
 function makePanel(kind,root){
  const p={kind,root};let panel=element('div','okMsgPanel');root.replaceChildren(panel);
  const title=element('h3','',kind==='push'?'Pushbeskeder':'Temabeskeder');
  const lead=element('div','sub',kind==='push'?'Ret pushoverskrifter, notifikationer og klubnavne.':'Ret kommentarer efter tema og banket beløb. Standardbeskeder og særlige roller kan også ændres.');
  const filter=element('div');p.category=element('select','fieldInput');p.category.id='okMsgCategory_'+kind;
  filter.append(label(kind==='push'?'Beskedtype':'Tema',p.category),p.category);
  const hint=element('div','hint',kind==='push'?'Felter: {name}, {amount}, {round}, {season}, {club}, {passed}, {rank}, {previous}. Brug kun de felter, der passer til beskedtypen.':'Feltet {navn} bliver erstattet med spillerens navn. Beløbsintervaller og tekstvalg er de samme som før.');
  p.list=element('div','okMsgList');p.count=element('div','small','Ingen ændringer');
  const saveBox=element('div','okMsgSave'),creds=element('div','okMsgAdminCreds');
  p.email=element('input','fieldInput');p.email.type='email';p.email.id='okMsgEmail_'+kind;p.email.autocomplete='username';p.email.placeholder='Administrator-e-mail';
  p.password=element('input','fieldInput');p.password.type='password';p.password.id='okMsgPassword_'+kind;p.password.autocomplete='current-password';p.password.placeholder='Administratorens adgangskode';
  const emailWrap=element('div'),pwWrap=element('div');emailWrap.append(label('Administrator-e-mail',p.email),p.email);pwWrap.append(label('Adgangskode',p.password),p.password);creds.append(emailWrap,pwWrap);
  const note=element('div','hint','Brug samme administrator-login som ved sæsonskifte. Ændringerne gælder for alle medlemmer.');
  p.status=element('div','okMsgStatus');p.status.setAttribute('role','status');p.status.setAttribute('aria-live','polite');
  const actions=element('div','okMsgActions');p.save=button('Gem ændringer','btn green');p.discard=button('Fortryd ændringer');p.reload=button('Genindlæs');
  actions.append(p.discard,p.save);saveBox.append(p.count,note,creds,p.status,actions,p.reload);
  panel.append(title,lead,filter,hint,p.list,saveBox);
  p.category.addEventListener('change',()=>showList(p));
  p.save.addEventListener('click',()=>save(p));p.discard.addEventListener('click',()=>{if(!confirm('Kassér alle ikke-gemte ændringer i denne fane?'))return;for(const d of changed(kind))drafts.delete(d.key);showList(p);status(p,'Ændringer kasseret.')});
  p.reload.addEventListener('click',()=>open(kind==='push'?'pushMessages':'themeMessages',true));
  panels[kind]=p;updateCounts();return p;
 }
 function fillCategories(p){
  const old=p.category.value,labels=p.kind==='push'?PUSH_NAMES:THEME_NAMES;
  p.category.replaceChildren();let all=[...new Set(rows.filter(r=>r.kind===p.kind).map(r=>r.category))];
  for(const k of Object.keys(labels)){if(!all.includes(k))continue;const o=element('option','',labels[k]);o.value=k;p.category.append(o)}
  if(all.includes(old))p.category.value=old;
 }
 async function open(tab,force=false){
  if(!admin())return;
  const kind=tab==='pushMessages'?'push':'theme',root=document.getElementById(kind==='push'?'adminPushMessages':'adminThemeMessages');
  if(!root)return;
  const p=panels[kind]||makePanel(kind,root);
  if(!p.email.value)p.email.value=emailCache||document.getElementById('renewSeasonEmail')?.value||'';
  if(!rows.length)p.list.replaceChildren(element('div','sub','Henter beskedtekster…'));
  try{await refresh(force);fillCategories(p);showList(p);if(force)status(p,'Listen er opdateret. Ikke-gemte rettelser er bevaret.');else if(p.status.dataset.error==='true')status(p,'')}
  catch(e){p.list.replaceChildren(element('div','sub','Kunne ikke hente beskeder. Tryk Genindlæs.'));status(p,e?.message||'Kunne ikke hente beskeder.',true)}
 }
 async function save(p){
  if(busy||!admin())return;
  const edits=changed(p.kind);if(!edits.length)return;
  if(edits.some(x=>!x.body.trim()))return status(p,'Alle beskeder skal indeholde en tekst.',true);
  const email=p.email.value.trim(),password=p.password.value;
  if(!email||!password)return status(p,'Indtast administrator-e-mail og adgangskode.',true);
  busy=true;updateCounts();showList(p);status(p,'Godkender og gemmer…');
  const authClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'oddset-message-admin-session'}});
  try{
   const {error:authError}=await authClient.auth.signInWithPassword({email,password});if(authError)throw new Error('Administrator-login mislykkedes.');
   const {data,error}=await authClient.rpc('ok_save_message_templates',{p_changes:edits.map(({key,old,body})=>({key,old,body}))});if(error)throw error;
   if(Number(data)!==edits.length)throw new Error('Kunne ikke bekræfte alle ændringer. Genindlæs listen.');
   emailCache=email;
   for(const e of edits){if(drafts.get(e.key)?.body===e.body)drafts.delete(e.key)}
   try{await refresh(true);fillCategories(p);status(p,edits.length+' ændring'+(edits.length>1?'er':'')+' gemt.')}
   catch(_){status(p,'Ændringerne er gemt. Tryk Genindlæs for at hente dem.')}
   if(p.kind==='push')window.okPush?.refresh();
  }catch(e){status(p,e?.message||'Kunne ikke gemme ændringerne.',true)}
  finally{p.password.value='';try{await authClient.auth.signOut({scope:'local'})}catch(_){}busy=false;showList(p);updateCounts()}
 }
 window.okMessageAdmin={open,text:(key,fallback)=>lookup.get(key)??fallback};
 function backgroundRefresh(){refresh().catch(()=>{});}
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')backgroundRefresh()});
 window.addEventListener('focus',backgroundRefresh);
 setInterval(()=>{if(document.visibilityState==='visible')backgroundRefresh()},90000);
 backgroundRefresh();
})();