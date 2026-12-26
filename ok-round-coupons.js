(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const gate=$('okRoundCouponsBtn'), overlay=$('okRoundCouponsOverlay');
 if(!gate||!overlay)return;
 const money=n=>Number(n||0).toLocaleString('da-DK',{style:'currency',currency:'DKK'});
 const amount=s=>{const v=String(s??'').trim().replace(/\s/g,'');if(!v||!/^\d+(?:[.,]\d{1,2})?$/.test(v)&&!/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(v))return NaN;return Number(v.includes(',')?v.replace(/\./g,'').replace(',','.'):v)};
 const statuses={pending:'I gang',won:'Vundet',lost:'Tabt',cancelled:'Annulleret',cashed:'Lukket med beløb'};
 function elem(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
 function button(text,fn,cls='btn'){const b=elem('button',cls,text);b.type='button';b.onclick=fn;return b}
 const isAdmin=()=>!!currentPerson()?.admin;
 let accessFor='',accessRows=[],accessTime=0,accessPromise=null,accessSeq=0,accessSaving=false,accessError='';
 const memberKey=()=>String(currentPerson()?.id||'');
 const enabled=()=>!!memberKey()&&accessFor===memberKey()&&accessRows.some(r=>String(r.id)===memberKey()&&r.enabled===true);
 const active=()=>enabled()&&!!currentDbRound?.id&&!isSeasonReadOnly()&&currentDbRound.status==='active';
 const ownRounds=()=>enabled()?memberRounds(currentPerson().id):[];
 const canView=()=>enabled()&&ownRounds().length>0;
 const key=()=>canView()?String(currentPerson().id)+':'+String(dbSeason?.id)+':'+String(currentDbRound?.id||'none'):'';
 let selectedRoundId='',formWasOpen=false;
 const selectedRound=()=>ownRounds().find(r=>String(r.id)===selectedRoundId);
 const writable=()=>active()&&String(currentDbRound.id)===selectedRoundId;
 const msg=(s,bad=false)=>{$('okRoundCouponsMessage').textContent=s;$('okRoundCouponsMessage').classList.toggle('error',bad)};
 let pendingConfirm=null;
 function clearConfirm(){pendingConfirm=null;const panel=$('okRoundCouponsConfirm');panel.hidden=true;panel.replaceChildren()}
 function ask(text,accept,cancel=()=>{}){
  if(pendingConfirm||busy||scanning)return;
  const panel=$('okRoundCouponsConfirm');const k=key();
  pendingConfirm={accept,cancel,k};panel.replaceChildren();
  const description=elem('div','',text),actions=elem('div','okRoundCouponActions');
  actions.append(button('Bekræft',()=>{const p=pendingConfirm;clearConfirm();if(p&&p.k===key()&&isOpen()&&!busy&&!scanning)p.accept()},'btn green'),button('Fortryd',()=>{const p=pendingConfirm;clearConfirm();p?.cancel()}));
  panel.append(description,actions);panel.hidden=false;
  panel.scrollIntoView({block:'nearest',behavior:'auto'});
 }
 const dirty=()=>balanceBufferDirty||$('saveStateBtn')?.classList.contains('saving');
 let context='',busy=false,writing=false,countEpoch=0,countKey='',rows=[],balance=0,draftId=null,loaded=false,scanning=false,scanSeq=0,worker=null,ocrScript=null,sharedText='',viewEpoch=0,uncertainId=null;
 const expanded=new Set();
 function updateCreationHeader(){
  const creating=overlay.classList.contains('couponCreating'),back=creating&&!uncertainId,closeBtn=$('okRoundCouponsClose');
  const title=$('okRoundCouponsTitle')||overlay.querySelector('.okCouponTitle>span:last-child');if(title)title.textContent=creating?'Opret kupon':'Mine kuponer';
  closeBtn.textContent=back?'‹ Tilbage':'✕ Luk';
  closeBtn.setAttribute('aria-label',back?'Tilbage til mine kuponer':'Luk kuponer');
  closeBtn.disabled=back&&(busy||scanning);
 }
 function showForm(show){
  const form=$('okRoundCouponsForm'),toggle=$('okRoundCouponsAdd'),creating=!!show&&writable();
  const changed=creating!==overlay.classList.contains('couponCreating');
  form.hidden=!creating;overlay.classList.toggle('couponCreating',creating);
  toggle.setAttribute('aria-expanded',String(creating));updateCreationHeader();
  if(changed)$('okRoundCouponScroll').scrollTop=0;
 }
 const isOpen=()=>overlay.classList.contains('open');
 function deadline(query,ms=12000){let timer;return Promise.race([Promise.resolve(query),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Forbindelsen svarer ikke. Prøv igen.')),ms)})]).finally(()=>clearTimeout(timer))}
 function receiveShare(){
  const m=location.hash.match(/^#ok-kupon=(.*)$/);if(!m)return;
  try{sharedText=decodeURIComponent(m[1]).slice(0,12000)}catch(_){sharedText=''}
  history.replaceState(history.state,'',location.pathname+location.search);
 }
 receiveShare();
 function fillOCR(text){
  showForm(true);
  const found=window.okParseCouponAmounts(text);
  $('okRoundCouponsStake').value=found.stake||'';$('okRoundCouponsPayout').value=found.payout||'';draftId=null;
  msg(found.stake&&found.payout?'Beløb aflæst. Kontrollér dem, før du gemmer.':found.stake?'Indsatsen er aflæst. Udfyld eventuelt den mulige udbetaling.':'Kunne ikke finde indsatsen. Indtast beløbet manuelt.',!found.stake);
 }
 function stopScan(){scanSeq++;scanning=false;if(worker){worker.terminate().catch(()=>{});worker=null}}
 async function scan(file){
  if(!file||!writable()||!loaded||busy||scanning)return;
  if(!file.type.startsWith('image/')||file.size>15*1024*1024){msg('Vælg et billede på højst 15 MB.',true);return}
  scanning=true;const scanId=++scanSeq,k=context;controls();msg('Aflæser screenshot…');
  const current=()=>scanId===scanSeq&&k===context&&k===key()&&overlay.classList.contains('open');
  let ownWorker;
  try{
   if(!window.Tesseract){
    if(!ocrScript)ocrScript=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';script.onload=resolve;script.onerror=()=>{ocrScript=null;reject(new Error('Tekstgenkendelse kunne ikke hentes'))};document.head.append(script)});
    await deadline(ocrScript,15000);
   }
   if(!current())return;
   ownWorker=await deadline(window.Tesseract.createWorker('eng',1,{logger:m=>{if(current()&&m.status==='recognizing text')msg('Aflæser screenshot… '+Math.round(m.progress*100)+'%')}}),30000);
   if(!current())return;worker=ownWorker;
   await ownWorker.setParameters({tessedit_pageseg_mode:'6'});
   let result=await deadline(ownWorker.recognize(file),30000),text=result.data.text;
   if(!current())return;
   const first=window.okParseCouponAmounts(text);
   if(!first.stake||!first.payout){await ownWorker.setParameters({tessedit_pageseg_mode:'3'});result=await deadline(ownWorker.recognize(file),30000);const second=window.okParseCouponAmounts(result.data.text);if((!!second.stake+!!second.payout)>(!!first.stake+!!first.payout))text=result.data.text}
   if(current())fillOCR(text);
  }catch(e){if(current())msg('Kunne ikke aflæse billedet. Indtast beløbene manuelt, eller vælg billedet igen.',true)}
  finally{if(current()){worker=null;scanning=false;controls();consumeShare()}try{if(ownWorker)await deadline(ownWorker.terminate(),3000)}catch{}}
 }
 
 function displayCount(n){
  const count=$('okRoundCouponsCount');if(!count)return;
  count.textContent=Number.isInteger(n)?n+' i gang':'– i gang';count.classList.toggle('hasActive',Number.isInteger(n)&&n>0);
 }
 async function refreshCount(){
  const k=active()?key():'',epoch=++countEpoch;if(!k){countKey='';displayCount(null);return}
  if(countKey!==k){countKey=k;displayCount(null)}
  try{const {count,error}=await supabaseClient.from('ok_round_coupons').select('id',{count:'exact',head:true}).eq('round_id',currentDbRound.id).eq('member_id',currentPerson().id).eq('status','pending');if(epoch===countEpoch&&k===key())displayCount(error?null:count)}
  catch(_){if(epoch===countEpoch&&k===key())displayCount(null)}
 }
 function consumeShare(){
  if(!sharedText||!isOpen()||busy||scanning||uncertainId||pendingConfirm||!active())return;
  if(!writable()){selectRound(String(currentDbRound.id));return}
  if(!loaded)return;
  if($('okRoundCouponsStake').value||$('okRoundCouponsPayout').value){
   ask('Erstat den ikke-gemte kupon med den nye delte kupon?',()=>{const t=sharedText;sharedText='';fillOCR(t)},()=>{sharedText=''});return
  }
  const t=sharedText;sharedText='';fillOCR(t);
 }
 async function refreshAccess(force=false){
  const id=memberKey();
  if(accessFor!==id){accessFor=id;accessRows=[];accessTime=0;accessError='';accessPromise=null;accessSaving=false;++accessSeq}
  if(!id||accessSaving)return;
  if(accessPromise)return accessPromise;
  if(!force&&Date.now()-accessTime<15000)return;
  const seq=++accessSeq;
  accessPromise=(async()=>{
   try{
    const {data,error}=await deadline(supabaseClient.rpc('ok_list_coupon_access'));
    if(seq!==accessSeq||id!==memberKey())return;
    if(error||!Array.isArray(data))throw error||new Error('Kuponadgang kunne ikke hentes.');
    accessRows=data;accessError='';
   }catch(e){if(seq===accessSeq&&id===memberKey()){accessError=e.message||'Kunne ikke hente kuponadgang.';accessRows=[]}}
   finally{if(seq===accessSeq){accessPromise=null;accessTime=Date.now();sync(false);renderAccessAdmin()}}
  })();
  return accessPromise;
 }
 function renderAccessAdmin(){
  const host=$('okCouponAccessList'),status=$('okCouponAccessStatus');
  if(!host||!status||!isAdmin())return;
  host.replaceChildren();
  status.textContent=accessError||(!accessRows.length?'Henter brugere…':'');
  if(accessError){const retry=button('Prøv igen',()=>openAccessAdmin());host.append(retry);return}
  for(const item of accessRows){
   const line=elem('label','okCouponAccessRow'),name=elem('span','',item.name+(String(item.id)===memberKey()?' (dig selv)':''));
   const check=elem('input');check.type='checkbox';check.checked=item.enabled===true;check.disabled=accessSaving;
   check.onchange=()=>saveAccess(item.id,check.checked);
   line.append(name,check);host.append(line);
  }
 }
 async function openAccessAdmin(){
  if(!isAdmin())return;
  renderAccessAdmin();await refreshAccess(true);renderAccessAdmin();
 }
 async function saveAccess(id,on){
  if(!isAdmin()||accessSaving)return;
  if(accessPromise)await accessPromise;
  if(!isAdmin()||accessSaving)return;
  const me=memberKey(),seq=++accessSeq;accessSaving=true;renderAccessAdmin();
  $('okCouponAccessStatus').textContent='Gemmer…';
  let feedback='';
  try{
   const {data,error}=await deadline(supabaseClient.rpc('ok_set_coupon_access',{p_member_id:id,p_enabled:on}));
   if(error||data!==on)throw error||new Error('Ændringen kunne ikke bekræftes.');
   if(seq!==accessSeq||me!==memberKey())return;
   accessRows=accessRows.map(r=>String(r.id)===String(id)?{...r,enabled:on}:r);feedback='Gemt.';
  }catch(e){feedback=e.message||'Ændringen kunne ikke gemmes.'}
  finally{if(seq===accessSeq&&me===memberKey()){accessSaving=false;accessTime=0;sync(false);await refreshAccess(true);renderAccessAdmin();$('okCouponAccessStatus').textContent=feedback}}
 }
 function sync(checkAccess=true){
  if(checkAccess)refreshAccess();
  const allowed=canView();gate.hidden=!allowed;const guide=$('okCouponProfileGuide');if(guide)guide.hidden=!enabled();refreshCount();
  const help=$('okRoundCouponsHelp');if(help){help.classList.remove('okCouponPilot');help.textContent=enabled()?'Kuponer opdaterer rundens saldo automatisk.':'Justér selv saldo og buffer efter vundne og tabte kuponer'}
  syncStatsVisibility();
  if(!allowed||context&&context!==key()){clearConfirm();stopScan();overlay.classList.remove('open');rows=[];loaded=false;context='';draftId=null;uncertainId=null;viewEpoch++;if(!writing)busy=false}
  if(active()&&sharedText&&!busy&&!dirty()){if(isOpen()){if(loaded||!writable())consumeShare();else refresh()}else setTimeout(()=>{if(sharedText&&!isOpen())open()},0)}
 }
 function close(){clearConfirm();stopScan();overlay.classList.remove('open');if(!writing){viewEpoch++;busy=false;loaded=false;if(!uncertainId){context='';draftId=null;rows=[]}}controls()}
 function controls(){
  $('okRoundCouponsSave').disabled=busy||scanning||!loaded||!writable();
  $('okRoundCouponsImage').disabled=busy||scanning||!loaded||!!uncertainId;
  $('okRoundCouponsStake').disabled=busy||scanning||!!uncertainId;
  $('okRoundCouponsPayout').disabled=busy||scanning||!!uncertainId;
  updateCreationHeader();
  $('okRoundCouponsAdd').hidden=!writable();$('okRoundCouponsAdd').disabled=busy||scanning||!loaded||!writable();
  $('okRoundCouponsRounds').querySelectorAll('button').forEach(b=>b.disabled=b.dataset.locked==='true'||busy||scanning||!!uncertainId);
  if(active()){round.disabled=writing;$('bufferInput').disabled=writing;$('bankBtn').disabled=writing;$('closeBtn').disabled=writing;}
  overlay.querySelectorAll('[data-coupon-action]').forEach(x=>x.disabled=busy||scanning||!loaded||!writable()||x.dataset.noPayout==='true');
 }
 const ALL='all';let statsSeq=0,statsContext='';
 function couponTotals(items){
  const t={count:0,stake:0,paid:0,net:0,pending:0,pendingStake:0,won:0,lost:0,cashed:0};
  for(const c of items){if(c.status==='cancelled')continue;const st=Math.round(Number(c.stake||0)*100),pay=Math.round(Number(c.actual_return||0)*100);
   t.count++;t.stake+=st;if(c.status==='pending'){t.pending++;t.pendingStake+=st}else{t.paid+=pay;t.net+=pay-st;if(['won','lost','cashed'].includes(c.status))t[c.status]++}}
  return t
 }
 const fromCents=n=>money(n/100);
 const netText=n=>(n>0?'+':'')+fromCents(n);
 function signed(el,n){el.textContent=netText(n);el.dataset.sign=n>0?'positive':n<0?'negative':'neutral'}
 async function seasonCoupons(){
  const id=memberKey(),ids=ownRounds().map(r=>String(r.id));if(!enabled()||!ids.length)return [];
  const result=[];for(let offset=0;;offset+=500){
   const {data,error}=await deadline(supabaseClient.from('ok_round_coupons').select('id,round_id,status,stake,actual_return').eq('member_id',id).in('round_id',ids).neq('status','cancelled').order('id',{ascending:true}).range(offset,offset+499));
   if(error)throw error;if(!enabled()||id!==memberKey())throw new Error('Kuponadgangen er ændret.');
   result.push(...(data||[]));if(!data||data.length<500)return result
  }
 }
 function bankedCents(r){return Math.round(Number(r.banked||0)*100)}
 function statsKey(){return key()+'|'+ownRounds().map(r=>String(r.id)+':'+bankedCents(r)).join(',')}
 function renderStats(host,items,roundList=ownRounds()){
  host.replaceChildren();const t=couponTotals(items),banked=roundList.reduce((sum,r)=>sum+bankedCents(r),0),kpis=elem('div','okCouponStatsGrid');
  const short=n=>(n/100).toLocaleString('da-DK',{maximumFractionDigits:2});
  const shortNet=n=>(n>0?'+':'')+short(n);
  for(const [label,value] of [['Samlet indsats',fromCents(t.stake)],['Udbetalt',fromCents(t.paid)],['Netto afsluttet',netText(t.net)],['Banket',fromCents(banked)]]){
   const cell=elem('div','okCouponStatsKpi');const v=elem('strong','',value);if(label==='Netto afsluttet')signed(v,t.net);if(label==='Banket')v.className='okCouponBanked';cell.append(elem('span','small',label),v);kpis.append(cell)
  }
  const counts=elem('div','okCouponStatsCounts');counts.append(elem('strong','',t.count+' kuponer'));
  for(const [label,icon,n,cls] of [['Vundet','✓',t.won,'okCouponWon'],['Tabt','✕',t.lost,'okCouponLost'],['Lukket med beløb','↔',t.cashed,'okCouponCashed'],['I gang','◷',t.pending,'okCouponPending']]){
   const tag=elem('span','okCouponStatsCount '+cls,icon+' '+n);tag.title=label+': '+n;tag.setAttribute('aria-label',label+': '+n);counts.append(tag)
  }
  host.append(kpis,counts);
  if(t.pending)host.append(elem('div','okCouponStatsOpenStake',fromCents(t.pendingStake)+' i aktive indsatser'));
  const table=elem('div','okCouponStatsTable'),head=elem('div','okCouponStatsRow okCouponStatsHeader');
  for(const label of ['Runde','Indsats','Udbetalt','Netto','Banket'])head.append(elem('span','',label));table.append(head);
  for(const r of roundList){
   const x=couponTotals(items.filter(c=>String(c.round_id)===String(r.id))),row=elem('div','okCouponStatsRow');const net=elem('strong','',shortNet(x.net));net.dataset.sign=x.net>0?'positive':x.net<0?'negative':'neutral';
   const label=elem('span','okCouponStatsRowCount','R '+r.round_number);if(x.count){const count=elem('small','',x.count+' stk.');count.title=x.won+' vundet · '+x.lost+' tabt · '+x.cashed+' lukket · '+x.pending+' i gang';label.append(count)}
   row.append(label,elem('span','',short(x.stake)),elem('span','',short(x.paid)),net,elem('strong','okCouponBanked',short(bankedCents(r))));table.append(row)
  }
  const total=elem('div','okCouponStatsRow okCouponStatsTotal');const totalNet=elem('strong','',shortNet(t.net));totalNet.dataset.sign=t.net>0?'positive':t.net<0?'negative':'neutral';
  total.append(elem('strong','','I alt'),elem('strong','',short(t.stake)),elem('strong','',short(t.paid)),totalNet,elem('strong','okCouponBanked',short(banked)));table.append(total);
  host.append(table,elem('p','okCouponStatsFootnote','Beløb i kr. · ✓ Vundet · ✕ Tabt · ↔ Lukket · ◷ I gang. Netto omfatter kun afsluttede kuponer. Banket er det registrerede beløb i runden (inkl. evt. buffer).'));
 }
 function syncStatsVisibility(){
  const tab=$('statsCouponsTab'),pane=$('statsCouponsPane'),host=$('okCouponStatsBody');if(!tab||!pane||!host)return;
  tab.hidden=!enabled();$('formCurveCard')?.classList.toggle('hasCouponStats',enabled());
  if(!enabled()){statsSeq++;statsContext='';host.replaceChildren();if(tab.classList.contains('active'))setStatsTab('club');return}
  if(tab.classList.contains('active')&&statsContext!==statsKey())loadStats()
 }
 async function loadStats(){
  const host=$('okCouponStatsBody');if(!host||!enabled())return;
  const k=key(),stamp=statsKey(),seq=++statsSeq;statsContext=stamp;host.replaceChildren(elem('p','sub','Henter kuponstatistik…'));
  try{const items=await seasonCoupons();if(seq===statsSeq&&enabled()&&k===key())renderStats(host,items)}
  catch(e){if(seq===statsSeq&&enabled()&&k===key()){host.replaceChildren(elem('p','sub','Kunne ikke hente kuponstatistik.'));host.append(button('Prøv igen',loadStats));statsContext=''}}
 }
 function renderRoundPicker(){
  const host=$('okRoundCouponsRounds');host.replaceChildren();
  for(const r of ownRounds()){
   const id=String(r.id),available=['active','closed'].includes(r.status);const b=button('',()=>selectRound(id),'okCouponRoundChoice');
   b.append(elem('span','okCouponRoundNumber',String(r.round_number)),elem('span','okCouponRoundMark',r.status==='active'?'Aktiv':r.status==='closed'?'✓':'–'));
   b.setAttribute('aria-pressed',String(id===selectedRoundId));b.setAttribute('aria-label','Runde '+r.round_number+(r.status==='active'?' · Aktiv':r.status==='closed'?' · Afsluttet':' · Ikke startet'));b.dataset.status=r.status;b.dataset.locked=String(!available);b.disabled=!available;host.append(b);
  }
  const all=button('Samlet',()=>selectRound(ALL),'okCouponRoundChoice okCouponAllChoice');all.setAttribute('aria-pressed',String(selectedRoundId===ALL));host.append(all);
  const r=selectedRound();$('okRoundCouponsBalanceLabel').textContent=selectedRoundId===ALL?'Sæson '+(dbSeason?.season_number||''):writable()?'Saldo i runden':'Runde '+(r?.round_number||'–');
  $('okRoundCouponsBalance').textContent=selectedRoundId===ALL?'Samlet':writable()?'–':r?.status==='closed'?'Afsluttet':r?.status==='not_started'?'Ikke startet':'Kun visning';
  $('okRoundCouponsSummary').hidden=true;
 }
 async function selectRound(id){
  if(busy||scanning||uncertainId||pendingConfirm||(id!==ALL&&!ownRounds().some(r=>String(r.id)===id&&['active','closed'].includes(r.status))))return;
  if(writable())formWasOpen=!$('okRoundCouponsForm').hidden;
  selectedRoundId=id;expanded.clear();rows=[];loaded=false;
  showForm(writable()&&formWasOpen);$('okRoundCouponsList').replaceChildren();renderRoundPicker();await refresh();
 }
 function showList(){
  const host=$('okRoundCouponsList');host.replaceChildren();
  if(writable())$('okRoundCouponsBalance').textContent=money(balance);
  const visible=rows.filter(c=>c.status!=='cancelled');if(writable()){++countEpoch;countKey=key();displayCount(visible.filter(c=>c.status==='pending').length)}
  const stake=visible.reduce((sum,c)=>sum+Number(c.stake||0),0),net=visible.filter(c=>c.status!=='pending').reduce((sum,c)=>sum+Number(c.actual_return||0)-Number(c.stake||0),0);
  $('okRoundCouponsTotal').textContent=String(visible.length);$('okRoundCouponsTotalStake').textContent=money(stake);$('okRoundCouponsNet').textContent=(net>0?'+':'')+money(net);$('okRoundCouponsNet').dataset.sign=net>0?'positive':net<0?'negative':'neutral';$('okRoundCouponsSummary').hidden=false;
  if(!visible.length)host.append(elem('p','sub','Ingen kuponer i denne runde.'));
  for(const coupon of visible){
   const card=elem('article','okRoundCouponCard'),line=elem('div','okRoundCouponLine'),head=elem('button','okRoundCouponSummary');
   head.type='button';
   const details=elem('div','okRoundCouponDetails');
   const badge=elem('span','okRoundCouponBadge',statuses[coupon.status]||coupon.status);badge.dataset.status=coupon.status;
   const values=elem('span','okRoundCouponRowValues');
   for(const [label,value] of [['Indsats',coupon.stake],coupon.status==='pending'?['Mulig udbetaling',coupon.potential_return]:['Udbetaling',coupon.actual_return]]){const box=elem('span','okRoundCouponRowValue');box.append(elem('span','small',label),elem('strong','',value==null?'–':money(value)));values.append(box)}
   const arrow=elem('span','okRoundCouponChevron');arrow.setAttribute('aria-hidden','true');
   const meta=elem('span','okRoundCouponMeta');meta.append(badge,arrow);head.append(meta,values);
   const id=String(coupon.id),setExpanded=show=>{details.hidden=!show;head.setAttribute('aria-expanded',String(show));if(show)expanded.add(id);else expanded.delete(id)};
   head.onclick=()=>setExpanded(details.hidden);
   details.append(elem('div','okRoundCouponDate',new Date(coupon.created_at).toLocaleDateString('da-DK',{day:'numeric',month:'short'})+' · '+new Date(coupon.created_at).toLocaleTimeString('da-DK',{hour:'2-digit',minute:'2-digit'})));
   line.append(head);card.append(line,details);setExpanded(expanded.has(id));
   if(writable()&&coupon.status==='pending'){
    const actions=elem('div','okRoundCouponActions okRoundCouponInlineActions');
    function actionIcon(action,label,symbol,fn){
     const b=button('',fn,'btn okRoundCouponIconButton');b.dataset.couponAction=action;b.title=label;b.setAttribute('aria-label',label);
     const icon=elem('span','okRoundCouponActionSymbol',symbol);icon.setAttribute('aria-hidden','true');if(action==='cashed')icon.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37a6 6 0 1 1-7.72 7.72M7 6h1v4m8.71 3.88.7.71-2.82 2.82"/></svg>';
     b.append(icon,elem('span','okRoundCouponActionLabel',action==='cashed'?'Luk':label));return b
    }
    for(const [action,label,symbol,description] of [['won','Vundet','✓','Tilføj '+money(coupon.potential_return)+' til rundens saldo?'],['lost','Tabt','✕','Markér kuponen som tabt? Indsatsen er allerede trukket.']]){
     const b=actionIcon(action,label,symbol,()=>{if(!busy&&!scanning&&loaded)ask(description,()=>change(action,coupon.id))});
     if(action==='won'&&coupon.potential_return==null){b.dataset.noPayout='true';b.title='Ingen mulig udbetaling – brug Luk med beløb'}actions.append(b);
    }
    const custom=elem('div','okRoundCouponCustom');custom.hidden=true;
    const field=elem('input','fieldInput');field.inputMode='decimal';field.placeholder='0,00';field.setAttribute('aria-label','Faktisk udbetaling inklusive indsats');
    const customBtn=actionIcon('cashed','Luk med beløb','',()=>{setExpanded(true);custom.hidden=!custom.hidden;if(!custom.hidden)field.focus()});actions.append(customBtn);
    actions.append(actionIcon('cancelled','Slet','🗑︎',()=>{if(!busy&&!scanning&&loaded)ask('Slet kuponen og tilbagefør '+money(coupon.stake)+'?',()=>change('cancelled',coupon.id))}));
    const submit=button('Gem udbetaling',()=>{const v=amount(field.value);if(!Number.isFinite(v)||v<0){msg('Indtast faktisk udbetaling i kroner.',true);return}if(!busy&&!scanning&&loaded)ask('Luk kuponen og læg '+money(v)+' til saldoen?',()=>change('cashed',coupon.id,null,null,v))},'btn green');submit.dataset.couponAction='cashed';
    custom.append(elem('span','small','Faktisk udbetaling (inkl. indsats)'),field,submit);line.append(actions);details.append(custom);
   }else if(writable()&&['won','lost','cashed'].includes(coupon.status)){
    const actions=elem('div','okRoundCouponActions okRoundCouponReopenActions');
    const b=button('↶ Genåbn',()=>{if(!busy&&!scanning&&loaded)ask(Number(coupon.actual_return)>0?'Genåbn kuponen? '+money(coupon.actual_return)+' tilbageføres fra rundens saldo.':'Genåbn kuponen? Saldoen ændres ikke.',()=>change('reopen',coupon.id))},'btn');b.dataset.couponAction='reopen';b.title='Genåbn afsluttet kupon';actions.append(b);line.append(actions);
   }
   host.append(card);
  }
  controls();
 }
 async function fetchRows(){
  const k=context,id=selectedRoundId,epoch=viewEpoch;if(!id||!canView()||k!==key()||(id!==ALL&&!['active','closed'].includes(selectedRound()?.status)))return false;
  if(id===ALL){const items=await seasonCoupons();if(k!==context||k!==key()||epoch!==viewEpoch||id!==selectedRoundId)return false;rows=items;loaded=true;renderStats($('okRoundCouponsList'),items);controls();return true}
  const [a,b]=await deadline(Promise.all([supabaseClient.from('ok_round_coupons').select('*').eq('round_id',id).eq('member_id',currentPerson().id).order('created_at',{ascending:false}),supabaseClient.from('member_rounds').select('balance,status').eq('id',id).maybeSingle()]));
  if(k!==context||k!==key()||epoch!==viewEpoch||id!==selectedRoundId)return false;
  if(a.error||b.error||!b.data||(writable()&&b.data.status!=='active'))throw new Error('Kuponer kunne ikke hentes. '+(a.error?.message||b.error?.message||'Runden er ikke aktiv.'));
  rows=a.data||[];balance=Number(b.data.balance);loaded=true;if(writable()&&!dirty())applyBalance();showList();return true;
 }
 function applyBalance(){
  round.value=formatDecimalInput(balance);currentDbRound.balance=balance;
  applyLocalBalanceBuffer();
 }
 function clearDraft(){draftId=null;uncertainId=null;$('okRoundCouponsStake').value='';$('okRoundCouponsPayout').value=''}
 async function refresh(){
  if(busy||scanning||!canView()||!isOpen())return;
  if(writable()&&dirty()){msg('Gem saldoændringer på forsiden, og prøv igen.',true);return}
  clearConfirm();const epoch=++viewEpoch;busy=true;loaded=false;controls();msg('Henter kuponer…');
  try{if(await fetchRows()){
   if(uncertainId&&rows.some(r=>r.id===uncertainId)){clearDraft();showForm(false);msg('Kuponen er allerede gemt.')}
   else msg(uncertainId?'Gemning blev ikke bekræftet. Du kan prøve igen med samme kupon.':'');
  }}catch(e){if(epoch===viewEpoch)msg(e.message,true)}
  finally{if(epoch===viewEpoch){busy=false;controls();consumeShare()}}
 }
 async function open(){
  if(!canView())return;
  if(writing){if(context===key()){overlay.classList.add('open');controls()}return}
  if(active()&&dirty()){showToast('Gem saldoændringer, før du åbner kuponer.');return}
  if(isOpen()){if(!busy)refresh();return}
  const preserve=context===key()&&!!uncertainId;
  context=key();busy=false;loaded=false;rows=[];
  selectedRoundId=String((active()?currentDbRound:ownRounds().filter(r=>r.status==='closed').at(-1)||ownRounds().find(r=>r.status==='active'))?.id||ALL);formWasOpen=preserve;
  if(!preserve){clearDraft();expanded.clear()}showForm(preserve);renderRoundPicker();
  $('okRoundCouponsImage').value='';$('okRoundCouponsList').replaceChildren();overlay.classList.add('open');$('okRoundCouponScroll').scrollTop=0;await refresh();
 }
 async function change(action,id,stake=null,payout=null,actual=null){
  if(busy||scanning||!loaded||!writable()||context!==key())return;
  if(dirty()){msg('Gem saldoændringer på forsiden, og prøv igen.',true);return}
  const k=context;busy=true;writing=true;controls();msg('Gemmer…');
  try{
   const {data,error}=await deadline(supabaseClient.rpc('ok_change_round_coupon_v2',{p_round_id:currentDbRound.id,p_coupon_id:id,p_action:action,p_expected_balance:balance,p_stake:stake,p_potential_return:payout,p_actual_return:actual}),15000);
   if(error||!data?.id)throw error||new Error('Gemning kunne ikke bekræftes.');
   if(k!==key()||k!==context)return;
   if(action==='create'){clearDraft();showForm(false)}else expanded.delete(String(id));
   // Commit has happened. Reload the existing app balance and totals, not a local arithmetic approximation.
   balance=Number(data.balance);$('okRoundCouponsBalance').textContent=money(balance);
   applyBalance();
   try{if(!await fetchRows())return;msg(action==='create'?'Kupon gemt. Indsatsen er trukket.':(action==='won'||action==='cashed')?'Udbetalingen er lagt til saldoen.':action==='lost'?'Kuponen er markeret tabt.':action==='reopen'?'Kuponen er genåbnet. Saldoen er opdateret.':'Kuponen er slettet, og indsatsen er tilbageført.')}
   catch(_){loaded=false;msg('Kuponen er gemt, men listen kunne ikke opdateres. Luk og åbn Kuponer igen.',true)}
  }catch(e){
   if(k!==context)return;
   if(action==='create'&&(!e.code||!/^\w{5}$/.test(e.code)))uncertainId=id;
   msg(e.message||'Kunne ikke gemme kuponen.',true);
   try{if(await fetchRows()&&action==='create'&&rows.some(r=>r.id===id)){clearDraft();showForm(false);msg('Kuponen er gemt.')}else if(action==='create'&&uncertainId)msg('Gemning blev ikke bekræftet. Prøv igen med samme kupon.',true)}catch(_){loaded=false;msg('Gemning kunne ikke kontrolleres. Luk og åbn Kuponer igen.',true)}
  }finally{busy=false;writing=false;controls();refreshCount();statsContext='';if($('statsCouponsTab')?.classList.contains('active'))loadStats();if(isOpen())consumeShare();else if(sharedText)sync()}
 }
 function submitCoupon(e){
  e?.preventDefault();if(busy||scanning||!loaded||!writable()||pendingConfirm)return;
  const stake=amount($('okRoundCouponsStake').value),payout=$('okRoundCouponsPayout').value.trim()?amount($('okRoundCouponsPayout').value):null;
  if(!Number.isFinite(stake)||stake<=0||(!uncertainId&&stake>balance)||(payout!==null&&(!Number.isFinite(payout)||payout<stake))){msg('Angiv en indsats inden for saldoen. Mulig udbetaling er valgfri og skal være inkl. indsatsen.',true);return}
  ask('Registrér kuponen og træk '+money(stake)+' fra rundens saldo?',()=>{
   if(amount($('okRoundCouponsStake').value)!==stake||($('okRoundCouponsPayout').value.trim()?amount($('okRoundCouponsPayout').value):null)!==payout){msg('Beløbet er ændret. Tryk Opret kupon igen.',true);return}
   if(!draftId)draftId=crypto.randomUUID();change('create',draftId,stake,payout);
  });
 }
 $('okRoundCouponsForm').onsubmit=submitCoupon;$('okRoundCouponsSave').onclick=submitCoupon;
 for(const name of ['okRoundCouponsStake','okRoundCouponsPayout'])$(name).addEventListener('input',()=>{if(!busy&&!uncertainId){draftId=null;clearConfirm()}});
 $('okRoundCouponsImage').onchange=e=>{const file=e.target.files?.[0];if(file){clearConfirm();$('okRoundCouponsStake').value='';$('okRoundCouponsPayout').value='';draftId=null;scan(file)}e.target.value=''};
 function onReturn(){receiveShare();refreshAccess(true);if(sharedText)sync(false);else if(isOpen()&&!busy&&!loaded)refresh()}
 window.addEventListener('hashchange',onReturn);window.addEventListener('pageshow',onReturn);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')onReturn()});
 $('okRoundCouponsAdd').onclick=()=>{if(!writable())return;showForm($('okRoundCouponsForm').hidden);clearConfirm()};
 gate.onclick=()=>open();$('okRoundCouponsClose').onclick=()=>{
  if(overlay.classList.contains('couponCreating')&&!uncertainId){if(busy||scanning)return;clearConfirm();showForm(false);msg('');return}
  close();
 };
 overlay.addEventListener('click',e=>{if(e.target===overlay)close()});
 // Stop round closure before any existing multi-write close procedure begins.
 async function canClose(){
  await refreshAccess(true);
  if(accessError||accessSaving){showToast('Kuponadgang kunne ikke kontrolleres. Prøv igen.');return false}
  if(!active())return true;
  if(busy||uncertainId||dirty()){showToast('Vent eller gem ændringer, før du lukker runden.');return false}
  const k=key();
  const [coupons,dbRound]=await Promise.all([supabaseClient.from('ok_round_coupons').select('id').eq('round_id',currentDbRound.id).eq('status','pending').limit(1),supabaseClient.from('member_rounds').select('balance').eq('id',currentDbRound.id).maybeSingle()]);const {data,error}=coupons;
  if(k!==key())return false;
  if(error||dbRound.error||!dbRound.data){showToast('Kunne ikke kontrollere åbne kuponer. Prøv igen.');return false}
  if(Math.abs(Number(dbRound.data.balance)-parseDecimalValue(round.value))>.005){showToast('Saldoen er ændret. Opdater appen før du lukker runden.');return false}
  if(data?.length){showToast('Afslut dine åbne kuponer, før du lukker runden.');return false}
  return true;
 }
 window.okRoundCoupons={sync,openAccessAdmin,loadStats,isWriting:()=>writing,canClose:async()=>{try{return await canClose()}catch(_){showToast('Kunne ikke kontrollere kuponer. Prøv igen.');return false}}};sync();
})();
