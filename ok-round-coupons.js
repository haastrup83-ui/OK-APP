(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const gate=$('okRoundCouponsBtn'), overlay=$('okRoundCouponsOverlay');
 if(!gate||!overlay)return;
 const money=n=>Number(n||0).toLocaleString('da-DK',{style:'currency',currency:'DKK'});
 const amount=s=>{const v=String(s??'').trim().replace(/\s/g,'');if(!v||!/^\d+(?:[.,]\d{1,2})?$/.test(v)&&!/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(v))return NaN;return Number(v.includes(',')?v.replace(/\./g,'').replace(',','.'):v)};
 const statuses={pending:'Afventer',won:'Vundet',lost:'Tabt',cancelled:'Annulleret'};
 function elem(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
 function button(text,fn,cls='btn'){const b=elem('button',cls,text);b.type='button';b.onclick=fn;return b}
 const isAdmin=()=>!!currentPerson()?.admin;
 const active=()=>isAdmin()&&!!currentDbRound?.id&&!isSeasonReadOnly()&&currentDbRound.status==='active';
 const key=()=>active()?String(currentPerson().id)+':'+String(currentDbRound.id):'';
 const msg=(s,bad=false)=>{$('okRoundCouponsMessage').textContent=s;$('okRoundCouponsMessage').classList.toggle('error',bad)};
 const dirty=()=>balanceBufferDirty||$('saveStateBtn')?.classList.contains('saving');
 let context='',busy=false,rows=[],balance=0,draftId=null,loaded=false;
 function sync(){
  const allowed=active();gate.hidden=!allowed;
  const help=$('okRoundCouponsHelp');if(help)help.classList.toggle('okCouponPilot',allowed);
  if(!allowed||context&&context!==key()){overlay.classList.remove('open');rows=[];loaded=false;context='';draftId=null}
 }
 function close(){if(busy)return;overlay.classList.remove('open');rows=[];loaded=false;context='';draftId=null}
 function controls(){
  $('okRoundCouponsSave').disabled=busy||!loaded;
  $('okRoundCouponsStake').disabled=busy;
  $('okRoundCouponsPayout').disabled=busy;
  $('okRoundCouponsClose').disabled=busy;
  overlay.querySelectorAll('[data-coupon-action]').forEach(x=>x.disabled=busy||!loaded);
 }
 function showList(){
  const host=$('okRoundCouponsList');host.replaceChildren();
  $('okRoundCouponsBalance').textContent=money(balance);
  if(!rows.length)host.append(elem('p','sub','Ingen kuponer i denne runde.'));
  for(const coupon of rows){
   const card=elem('article','okRoundCouponCard'),head=elem('div','okRoundCouponHead');
   const badge=elem('span','okRoundCouponBadge',statuses[coupon.status]||coupon.status);badge.dataset.status=coupon.status;
   head.append(elem('strong','',new Date(coupon.created_at).toLocaleDateString('da-DK',{day:'numeric',month:'short'})+' · '+new Date(coupon.created_at).toLocaleTimeString('da-DK',{hour:'2-digit',minute:'2-digit'})),badge);
   const values=elem('div','okRoundCouponAmounts');for(const [label,value] of [['Indsats',coupon.stake],['Mulig udbetaling',coupon.potential_return]]){const box=elem('div');box.append(elem('span','small',label),elem('strong','',money(value)));values.append(box)}
   card.append(head,values);
   if(coupon.status==='pending'){
    const actions=elem('div','okRoundCouponActions');
    for(const [action,label,cls,description] of [['won','✓ Vundet','btn green','Tilføj '+money(coupon.potential_return)+' til rundens saldo?'],['lost','✕ Tabt','btn','Markér kuponen som tabt? Indsatsen er allerede trukket.'],['cancelled','Annuller','btn','Annuller kuponen og tilbagefør '+money(coupon.stake)+'?']]){
     const b=button(label,()=>{if(!busy&&loaded&&confirm(description))change(action,coupon.id)},cls);b.dataset.couponAction=action;actions.append(b);
    }
    card.append(actions);
   }
   host.append(card);
  }
  controls();
 }
 async function fetchRows(){
  const k=context,id=currentDbRound?.id;if(!id||!active()||k!==key())return false;
  const [a,b]=await Promise.all([supabaseClient.from('ok_round_coupons').select('*').eq('round_id',id).eq('member_id',currentPerson().id).order('created_at',{ascending:false}),supabaseClient.from('member_rounds').select('balance,status').eq('id',id).maybeSingle()]);
  if(k!==context||k!==key())return false;
  if(a.error||b.error||!b.data||b.data.status!=='active')throw new Error('Kuponer kunne ikke hentes. '+(a.error?.message||b.error?.message||'Runden er ikke aktiv.'));
  rows=a.data||[];balance=Number(b.data.balance);loaded=true;showList();return true;
 }
 async function open(){
  if(!active()||busy)return;
  if(dirty()){showToast('Gem saldoændringer, før du åbner kuponer.');return}
  context=key();busy=true;loaded=false;draftId=null;rows=[];$('okRoundCouponsStake').value='';$('okRoundCouponsPayout').value='';$('okRoundCouponsList').replaceChildren();$('okRoundCouponsBalance').textContent='–';overlay.classList.add('open');msg('Henter kuponer…');controls();
  try{if(await fetchRows())msg('')}catch(e){msg(e.message,true)}finally{busy=false;controls()}
 }
 async function change(action,id,stake=null,payout=null){
  if(busy||!loaded||!active()||context!==key()||dirty())return;
  const k=context;busy=true;controls();msg('Gemmer…');
  try{
   const {data,error}=await supabaseClient.rpc('ok_change_round_coupon',{p_round_id:currentDbRound.id,p_coupon_id:id,p_action:action,p_expected_balance:balance,p_stake:stake,p_potential_return:payout});
   if(error||!data?.id)throw error||new Error('Gemning kunne ikke bekræftes.');
   if(k!==key()||k!==context)return;
   if(action==='create'){draftId=null;$('okRoundCouponsStake').value='';$('okRoundCouponsPayout').value=''}
   // Commit has happened. Reload the existing app balance and totals, not a local arithmetic approximation.
   balance=Number(data.balance);$('okRoundCouponsBalance').textContent=money(balance);
   round.value=formatDecimalInput(balance);currentDbRound.balance=balance;applyLocalBalanceBuffer();
   try{await reloadAfterWrite();if(!await fetchRows())return;msg(action==='create'?'Kupon gemt. Indsatsen er trukket.':action==='won'?'Udbetalingen er lagt til saldoen.':action==='lost'?'Kuponen er markeret tabt.':'Indsatsen er tilbageført.')}
   catch(_){loaded=false;msg('Kuponen er gemt, men listen kunne ikke opdateres. Luk og åbn Kuponer igen.',true)}
  }catch(e){
   if(k!==context)return;
   msg(e.message||'Kunne ikke gemme kuponen.',true);
   try{await fetchRows()}catch(_){loaded=false}
  }finally{busy=false;controls()}
 }
 $('okRoundCouponsForm').onsubmit=e=>{
  e.preventDefault();if(busy||!loaded||!active())return;
  const stake=amount($('okRoundCouponsStake').value),payout=amount($('okRoundCouponsPayout').value);
  if(!Number.isFinite(stake)||stake<=0||stake>balance||!Number.isFinite(payout)||payout<stake){msg('Angiv en indsats inden for saldoen og den samlede mulige udbetaling (inkl. indsatsen).',true);return}
  if(!confirm('Registrér kuponen og træk '+money(stake)+' fra rundens saldo?'))return;
  if(!draftId)draftId=crypto.randomUUID();change('create',draftId,stake,payout);
 };
 for(const name of ['okRoundCouponsStake','okRoundCouponsPayout'])$(name).addEventListener('input',()=>{if(!busy)draftId=null});
 gate.onclick=open;$('okRoundCouponsClose').onclick=close;
 overlay.addEventListener('click',e=>{if(e.target===overlay)close()});
 // Stop round closure before any existing multi-write close procedure begins.
 async function canClose(){
  if(!active())return true;
  if(busy||dirty()){showToast('Vent eller gem ændringer, før du lukker runden.');return false}
  const k=key();
  const [coupons,dbRound]=await Promise.all([supabaseClient.from('ok_round_coupons').select('id').eq('round_id',currentDbRound.id).eq('status','pending').limit(1),supabaseClient.from('member_rounds').select('balance').eq('id',currentDbRound.id).maybeSingle()]);const {data,error}=coupons;
  if(k!==key())return false;
  if(error||dbRound.error||!dbRound.data){showToast('Kunne ikke kontrollere åbne kuponer. Prøv igen.');return false}
  if(Math.abs(Number(dbRound.data.balance)-parseDecimalValue(round.value))>.005){showToast('Saldoen er ændret. Opdater appen før du lukker runden.');return false}
  if(data?.length){showToast('Afslut dine åbne kuponer, før du lukker runden.');return false}
  return true;
 }
 window.okRoundCoupons={sync,canClose:async()=>{try{return await canClose()}catch(_){showToast('Kunne ikke kontrollere kuponer. Prøv igen.');return false}}};sync();
})();
