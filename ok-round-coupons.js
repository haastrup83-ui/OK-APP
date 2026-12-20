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
 const active=()=>isAdmin()&&!!currentDbRound?.id&&!isSeasonReadOnly()&&currentDbRound.status==='active';
 const key=()=>active()?String(currentPerson().id)+':'+String(currentDbRound.id):'';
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
 function showForm(show){const form=$('okRoundCouponsForm'),toggle=$('okRoundCouponsAdd');form.hidden=!show;toggle.setAttribute('aria-expanded',String(show));toggle.textContent=show?'− Skjul oprettelse':'+ Tilføj kupon'}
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
  if(!file||!active()||!loaded||busy||scanning)return;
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
  const k=key(),epoch=++countEpoch;if(!k){countKey='';displayCount(null);return}
  if(countKey!==k){countKey=k;displayCount(null)}
  try{const {count,error}=await supabaseClient.from('ok_round_coupons').select('id',{count:'exact',head:true}).eq('round_id',currentDbRound.id).eq('member_id',currentPerson().id).eq('status','pending');if(epoch===countEpoch&&k===key())displayCount(error?null:count)}
  catch(_){if(epoch===countEpoch&&k===key())displayCount(null)}
 }
 function consumeShare(){
  if(!sharedText||!isOpen()||busy||scanning||!loaded||uncertainId||pendingConfirm)return;
  if($('okRoundCouponsStake').value||$('okRoundCouponsPayout').value){
   ask('Erstat den ikke-gemte kupon med den nye delte kupon?',()=>{const t=sharedText;sharedText='';fillOCR(t)},()=>{sharedText=''});return
  }
  const t=sharedText;sharedText='';fillOCR(t);
 }
 function sync(){
  const allowed=active();gate.hidden=!allowed;refreshCount();
  const help=$('okRoundCouponsHelp');if(help)help.classList.toggle('okCouponPilot',allowed);
  if(!allowed||context&&context!==key()){clearConfirm();stopScan();overlay.classList.remove('open');rows=[];loaded=false;context='';draftId=null;uncertainId=null;viewEpoch++;if(!writing)busy=false}
  if(allowed&&sharedText&&!busy&&!dirty()){if(isOpen()){if(loaded)consumeShare();else refresh()}else setTimeout(()=>{if(sharedText&&!isOpen())open()},0)}
 }
 function close(){clearConfirm();stopScan();overlay.classList.remove('open');if(!writing){viewEpoch++;busy=false;loaded=false;if(!uncertainId){context='';draftId=null;rows=[]}}controls()}
 function controls(){
  $('okRoundCouponsSave').disabled=busy||scanning||!loaded;
  $('okRoundCouponsImage').disabled=busy||scanning||!loaded||!!uncertainId;
  $('okRoundCouponsStake').disabled=busy||scanning||!!uncertainId;
  $('okRoundCouponsPayout').disabled=busy||scanning||!!uncertainId;
  $('okRoundCouponsClose').disabled=false;
  $('okRoundCouponsAdd').disabled=busy||scanning||!loaded;
  if(active()){round.disabled=writing;$('bufferInput').disabled=writing;$('bankBtn').disabled=writing;$('closeBtn').disabled=writing;}
  overlay.querySelectorAll('[data-coupon-action]').forEach(x=>x.disabled=busy||scanning||!loaded||x.dataset.noPayout==='true');
 }
 function showList(){
  const host=$('okRoundCouponsList');host.replaceChildren();
  $('okRoundCouponsBalance').textContent=money(balance);
  const visible=rows.filter(c=>c.status!=='cancelled');++countEpoch;countKey=key();displayCount(visible.filter(c=>c.status==='pending').length);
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
   if(coupon.status==='pending'){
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
   }else if(['won','lost','cashed'].includes(coupon.status)){
    const actions=elem('div','okRoundCouponActions okRoundCouponReopenActions');
    const b=button('↶ Genåbn',()=>{if(!busy&&!scanning&&loaded)ask(Number(coupon.actual_return)>0?'Genåbn kuponen? '+money(coupon.actual_return)+' tilbageføres fra rundens saldo.':'Genåbn kuponen? Saldoen ændres ikke.',()=>change('reopen',coupon.id))},'btn');b.dataset.couponAction='reopen';b.title='Genåbn afsluttet kupon';actions.append(b);line.append(actions);
   }
   host.append(card);
  }
  controls();
 }
 async function fetchRows(){
  const k=context,id=currentDbRound?.id,epoch=viewEpoch;if(!id||!active()||k!==key())return false;
  const [a,b]=await deadline(Promise.all([supabaseClient.from('ok_round_coupons').select('*').eq('round_id',id).eq('member_id',currentPerson().id).order('created_at',{ascending:false}),supabaseClient.from('member_rounds').select('balance,status').eq('id',id).maybeSingle()]));
  if(k!==context||k!==key()||epoch!==viewEpoch)return false;
  if(a.error||b.error||!b.data||b.data.status!=='active')throw new Error('Kuponer kunne ikke hentes. '+(a.error?.message||b.error?.message||'Runden er ikke aktiv.'));
  rows=a.data||[];balance=Number(b.data.balance);loaded=true;if(!dirty())applyBalance();showList();return true;
 }
 function applyBalance(){
  round.value=formatDecimalInput(balance);currentDbRound.balance=balance;
  applyLocalBalanceBuffer();
 }
 function clearDraft(){draftId=null;uncertainId=null;$('okRoundCouponsStake').value='';$('okRoundCouponsPayout').value=''}
 async function refresh(){
  if(busy||scanning||!active()||!isOpen())return;
  if(dirty()){msg('Gem saldoændringer på forsiden, og prøv igen.',true);return}
  clearConfirm();const epoch=++viewEpoch;busy=true;loaded=false;controls();msg('Henter kuponer…');
  try{if(await fetchRows()){
   if(uncertainId&&rows.some(r=>r.id===uncertainId)){clearDraft();showForm(false);msg('Kuponen er allerede gemt.')}
   else msg(uncertainId?'Gemning blev ikke bekræftet. Du kan prøve igen med samme kupon.':'');
  }}catch(e){if(epoch===viewEpoch)msg(e.message,true)}
  finally{if(epoch===viewEpoch){busy=false;controls();consumeShare()}}
 }
 async function open(){
  if(!active())return;
  if(writing){if(context===key()){overlay.classList.add('open');controls()}return}
  if(dirty()){showToast('Gem saldoændringer, før du åbner kuponer.');return}
  if(isOpen()){if(!busy)refresh();return}
  const preserve=context===key()&&!!uncertainId;
  context=key();busy=false;loaded=false;rows=[];
  if(!preserve){clearDraft();expanded.clear()}showForm(preserve);
  $('okRoundCouponsImage').value='';$('okRoundCouponsList').replaceChildren();$('okRoundCouponsBalance').textContent='–';overlay.classList.add('open');$('okRoundCouponScroll').scrollTop=0;await refresh();
 }
 async function change(action,id,stake=null,payout=null,actual=null){
  if(busy||scanning||!loaded||!active()||context!==key())return;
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
  }finally{busy=false;writing=false;controls();refreshCount();if(isOpen())consumeShare();else if(sharedText)sync()}
 }
 function submitCoupon(e){
  e?.preventDefault();if(busy||scanning||!loaded||!active()||pendingConfirm)return;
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
 function onReturn(){receiveShare();if(sharedText)sync();else if(isOpen()&&!busy&&!loaded)refresh()}
 window.addEventListener('hashchange',onReturn);window.addEventListener('pageshow',onReturn);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')onReturn()});
 $('okRoundCouponsAdd').onclick=()=>{showForm($('okRoundCouponsForm').hidden);clearConfirm()};
 gate.onclick=()=>open();$('okRoundCouponsClose').onclick=close;
 overlay.addEventListener('click',e=>{if(e.target===overlay)close()});
 // Stop round closure before any existing multi-write close procedure begins.
 async function canClose(){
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
 window.okRoundCoupons={sync,isWriting:()=>writing,canClose:async()=>{try{return await canClose()}catch(_){showToast('Kunne ikke kontrollere kuponer. Prøv igen.');return false}}};sync();
})();
