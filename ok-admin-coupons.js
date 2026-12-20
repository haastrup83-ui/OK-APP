(() => {
 'use strict';
 const money=n=>Number(n||0).toLocaleString('da-DK',{style:'currency',currency:'DKK'});
 const number=s=>{const v=String(s??'').trim().replace(/\s/g,'');return v.includes(',')?Number(v.replace(/\./g,'').replace(',','.')):Number(v)};
 const labels={pending:'Afventer',won:'Vundet',lost:'Tabt',cashed:'Lukket før tid',void:'Annulleret'};
 const legLabels={pending:'Afventer',live:'I gang',won:'Vundet',lost:'Tabt',void:'Annulleret'};
 const blank=()=>({home:'',away:'',pick:'',market:'',odds:'',time:'',status:'pending'});
 // OCR text is only a suggestion; always reviewed before a database write.
 function parseCoupon(text){
  const lines=String(text).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const all=lines.join('\n'), stake=all.match(/Indsats\s*[:\-]?\s*([\d.,]+)\s*kr/i)?.[1]||all.match(/([\d.,]+)\s*kr\.?\s*\d+[- ]?linger/i)?.[1]||'';
  const payout=all.match(/Gevinst\s*[:\-]?\s*([\d.,]+)\s*kr/i)?.[1]||'';
  const footer=lines.findIndex(x=>/^Indsats\b/i.test(x));
  const result=[];
  for(let i=0;i<lines.length;i++){
   const m=lines[i].match(/^\s*(?:[○◯●•°]\s*|[oO0]\s+)?(.*?)\s+(\d{1,3}[.,]\d{2})\s*$/);
   if(!m||!m[1]||/^kr\b|^session|^gevin|^indsats|^\d/i.test(m[1])||(footer>=0&&i>=footer))continue;
   const market=lines[i+1]||'';
   if(!/resultat|scorer|chance|mål|handicap|vinder|over|under|halvleg|hjørne|kort|hold|spiller/i.test(market))continue;
   const clean=s=>String(s||'').replace(/^[^\p{L}\p{N}]+/u,'').replace(/\s+(?:man|tir|ons|tor|fre|lør|søn)\s+\d{1,2}\s+\w+.*$/i,'').replace(/\s+\d{1,2}:\d{2}.*$/,'').trim();
   const pair=[];let time='';
   for(let j=i+2;j<Math.min(lines.length,i+7);j++){
    const l=lines[j];if(j>i+2&&/\s\d{1,3}[.,]\d{2}$/.test(l)||/^(indsats|gevinst|luk væddemål)/i.test(l))break;
    const date=l.match(/(?:man|tir|ons|tor|fre|lør|søn)\s+\d{1,2}\s+\w+/i)?.[0], hour=l.match(/\b\d{1,2}:\d{2}\b/)?.[0];
    if(date)time=date;if(hour)time=(time+' '+hour).trim();
    if(/^(?:man|tir|ons|tor|fre|lør|søn)\s+\d|^\d{1,2}:\d{2}$/i.test(l))continue;
    if(pair.length<2&&clean(l))pair.push(clean(l));if(pair.length===2&&hour)break;
   }
   result.push({...blank(),pick:m[1].trim(),odds:m[2],market,home:pair[0]||'',away:pair[1]||'',time});
  }
  // Common two-column OCR footer output: labels appear together on one line.
  const footerPair=all.match(/Indsats\s+Gevinst\s*\n\s*([\d.,]+)\s*kr\.?\s+([\d.,]+)\s*kr/i);
  return {stake:footerPair?.[1]||stake||'',potential_return:footerPair?.[2]||payout||'',selections:result.slice(0,30)};
 }
 if(typeof module!=='undefined'&&module.exports){module.exports={parseCoupon,number};return}
 const root=document.getElementById('adminCoupons');
 if(!root)return;
 const admin=()=>!!currentPerson()?.admin;
 const owner=()=>String(currentPerson()?.id||'');
 const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el};
 const btn=(text,action,cls='btn')=>{const b=node('button',cls,text);b.type='button';b.addEventListener('click',action);return b};
 const field=(title,value='',type='text')=>{const l=node('label','okCouponField'),a=node('span','small',title),i=node('input','fieldInput');i.type=type;i.value=value??'';i.maxLength=160;l.append(a,i);return {l,i}};
 const select=(title,opts,value)=>{const l=node('label','okCouponField'),a=node('span','small',title),i=node('select','fieldInput');for(const [v,t] of Object.entries(opts)){const o=node('option','',t);o.value=v;i.append(o)}i.value=String(value);l.append(a,i);return {l,i}};
 let rows=[],actor='',version=0,busy=false,editing=null,previewUrl='',ocrLoading=null,form=null,list=null,message=null;
 const sessionKey=()=>owner()+':'+String(dbSeason?.id||'');
 const valid=()=>admin()&&actor===sessionKey()&&root.closest('.overlay')?.classList.contains('open');
 const status=(s,error=false)=>{if(message){message.textContent=s;message.style.color=error?'#ff8b8b':''}};
 function releaseImage(){if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=''}}
 function clear(){version++;releaseImage();rows=[];actor='';editing=null;busy=false;root.replaceChildren();form=list=message=null}
 function make(tag,childs,cls=''){const e=node(tag,cls);e.append(...childs);return e}
 function show(){
  if(!admin()||!dbSeason?.id)return;
  if(actor===sessionKey()&&root.childElementCount)return;clear();actor=sessionKey();const buildId=version;
  const header=make('div',[node('h3','','Mine kuponer'),node('div','sub','Admin-test · Kun din konto kan læse og gemme kuponer. Saldo og stilling ændres ikke.')]);
  message=node('div','hint');message.setAttribute('role','status');
  form=node('div','okCouponForm');form.hidden=true;list=node('div','okCouponList');
  root.append(header,make('div',[btn('+ Ny kupon',()=>editor(), 'btn green'),btn('Opdater',()=>load(buildId))],'okCouponActions'),message,form,list);
  load(buildId);
 }
 async function load(v=version){
  if(!valid())return;status('Henter kuponer…');
  const {data,error}=await supabaseClient.from('ok_admin_coupons').select('*').eq('member_id',owner()).eq('season_id',dbSeason.id).order('created_at',{ascending:false});
  if(v!==version||!valid())return;
  if(error){status('Kunne ikke hente kuponer. '+error.message,true);return}
  rows=data||[];renderList();status('');
 }
 function renderList(){
  if(!list||!valid())return;list.replaceChildren();
  const settled=rows.filter(r=>r.status!=='pending'), net=settled.reduce((s,r)=>s+Number(r.actual_return)-Number(r.stake),0);
  list.append(make('div',[[rows.length,'Kuponer'],[money(rows.reduce((s,r)=>s+Number(r.stake),0)),'Samlet indsats'],[money(net),'Realiseret resultat']].map(([n,t])=>make('div',[node('span','small',t),node('strong','',String(n))])),'okCouponStats'));
  if(!rows.length)list.append(node('p','sub','Ingen kuponer i denne sæson endnu.'));
  for(const r of rows){
   const card=node('article','okCouponCard');
   const pill=node('span','okCouponPill',labels[r.status]||r.status);pill.dataset.state=r.status;
   const date=new Date(r.created_at).toLocaleDateString('da-DK');
   card.append(make('div',[node('strong','',r.selections.length+' valg · Runde '+r.round_number),pill],'okCouponHead'),node('div','small',date+' · '+r.selections.filter(x=>['won','lost','void'].includes(x.status)).length+' af '+r.selections.length+' afgjort'));
   card.append(make('div',[[money(r.stake),'Indsats'],[money(r.potential_return),'Mulig udbetaling'],[r.actual_return==null?'–':money(r.actual_return),'Faktisk udbetaling']].map(([n,t])=>make('div',[node('span','small',t),node('strong','',n)])),'okCouponStats'));
   for(const leg of r.selections){const badge=node('span','okCouponPill',legLabels[leg.status]||'Afventer');badge.dataset.state=leg.status;card.append(make('div',[make('div',[node('strong','',leg.home+' – '+leg.away),node('div','small',[leg.pick,leg.market,leg.time].filter(Boolean).join(' · '))]),make('div',[node('strong','',Number(leg.odds).toLocaleString('da-DK',{minimumFractionDigits:2})),badge])],'okCouponLeg'))}
   card.append(make('div',[btn('Ret / opdater status',()=>editor(r)),btn('Slet',()=>remove(r))],'okCouponActions'));list.append(card);
  }
 }
 async function remove(row){
  if(busy||!valid()||!confirm('Slet denne kupon permanent?'))return;
  busy=true;const v=version;try{const {data,error}=await supabaseClient.from('ok_admin_coupons').delete().eq('id',row.id).eq('member_id',owner()).select('id');if(error||!data?.length)throw error||new Error('Sletning blev ikke bekræftet.');if(v===version&&valid()){await load(v);status('Kupon slettet.')}}catch(e){if(v===version)status(e.message,true)}finally{if(v===version)busy=false}
 }
 function editor(row=null){
  if(busy||!valid())return;if(!form.hidden&&!confirm('Kassér den nuværende kladde?'))return;releaseImage();editing=row?.id||null;form.replaceChildren();form.hidden=false;
  const draftId=Symbol();form._draft=draftId;
  const active=currentDbRound?.round_number||1;
  const round=select('Runde',Object.fromEntries(Array.from({length:Number(dbSeason.round_count||7)},(_,i)=>[i+1,'Runde '+(i+1)])),row?.round_number||active);
  const stake=field('Indsats (kr.)',row?.stake),payout=field('Mulig udbetaling (kr.)',row?.potential_return);
  stake.i.inputMode=payout.i.inputMode='decimal';
  const state=select('Kuponstatus',labels,row?.status||'pending'),actual=field('Faktisk udbetaling (kr.)',row?.actual_return??'');actual.i.inputMode='decimal';
  const matchHost=node('div','okCouponMatches'),entries=[];
  const setState=()=>{actual.l.hidden=state.i.value==='pending';if(state.i.value==='lost')actual.i.value='0';};
  state.i.onchange=setState;setState();
  function add(data=blank()){
   if(entries.length>=30)return;
   const a=field('Hjemmehold',data.home),b=field('Udehold',data.away),c=field('Spilvalg',data.pick),d=field('Spiltype',data.market),e=field('Odds',data.odds),f=field('Dato / tidspunkt',data.time),g=select('Kampstatus',legLabels,data.status||'pending');e.i.inputMode='decimal';
   const wrap=node('div','okCouponMatch'),entry={wrap,a,b,c,d,e,f,g};entries.push(entry);
   wrap.append(make('div',[node('strong','','Kamp'),btn('Fjern',()=>{if(entries.length===1)return;entries.splice(entries.indexOf(entry),1);wrap.remove()})],'okCouponHead'),make('div',[a.l,b.l,c.l,d.l,e.l,f.l,g.l],'okCouponGrid'));matchHost.append(wrap);
  }
  (row?.selections?.length?row.selections:[blank()]).forEach(add);
  const upload=node('input','fieldInput');upload.type='file';upload.accept='image/*';
  const img=node('img','okCouponImage');img.hidden=true;img.alt='Dit valgte screenshot';
  const raw=node('textarea','fieldInput');raw.rows=5;raw.placeholder='Aflæst tekst vises her';raw.hidden=true;
  const scan=btn('Aflæs screenshot',async()=>{
   if(!valid()||form._draft!==draftId||!upload.files?.[0]||busy)return;
   if(!confirm('Aflæs billedet og erstat kampfelterne i kladden?'))return;
   scan.disabled=true;const v=version, file=upload.files[0];status('Indlæser tekstgenkendelse…');
   let worker;try{
    if(!window.Tesseract){if(!ocrLoading)ocrLoading=new Promise((res,rej)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';s.onload=res;s.onerror=()=>{ocrLoading=null;rej(new Error('Kunne ikke indlæse tekstgenkendelse.'))};document.head.append(s)});await ocrLoading}
    worker=await window.Tesseract.createWorker('dan+eng',1,{logger:m=>{if(v===version&&form?._draft===draftId&&m.status==='recognizing text')status('Aflæser tekst… '+Math.round(m.progress*100)+'%')}});
    const result=await worker.recognize(file);if(v!==version||!valid()||form?._draft!==draftId)return;
    raw.hidden=false;raw.value=result.data.text;const parsed=parseCoupon(raw.value);
    if(parsed.stake)stake.i.value=parsed.stake;if(parsed.potential_return)payout.i.value=parsed.potential_return;
    if(parsed.selections.length){entries.splice(0);matchHost.replaceChildren();parsed.selections.forEach(add)}
    status(parsed.selections.length?'Aflæst '+parsed.selections.length+' valg. Kontrollér alle felter før du gemmer.':'Ingen kampe genkendt automatisk. Brug den aflæste tekst til at udfylde felterne.',!parsed.selections.length);
   }catch(e){if(v===version&&form?._draft===draftId)status('Tekstgenkendelse mislykkedes. Indtast oplysningerne manuelt.',true)}finally{try{await worker?.terminate()}catch{}scan.disabled=false}
  });scan.disabled=true;
  upload.onchange=()=>{releaseImage();const f=upload.files?.[0];scan.disabled=true;img.hidden=true;if(!f)return;if(f.size>15*1024*1024||!f.type.startsWith('image/')){status('Vælg et billede på højst 15 MB.',true);upload.value='';return}previewUrl=URL.createObjectURL(f);img.src=previewUrl;img.hidden=false;scan.disabled=false};
  const save=btn('Godkend og gem',async()=>{
   if(busy||!valid()||form._draft!==draftId)return;
   const selections=entries.map(({a,b,c,d,e,f,g})=>({home:a.i.value.trim(),away:b.i.value.trim(),pick:c.i.value.trim(),market:d.i.value.trim(),odds:number(e.i.value),time:f.i.value.trim(),status:g.i.value}));
   const s=number(stake.i.value),p=number(payout.i.value),actualValue=state.i.value==='pending'?null:number(actual.i.value);
   if(!stake.i.value.trim()||!payout.i.value.trim()||!Number.isFinite(s)||s<=0||!Number.isFinite(p)||p<0||selections.some(x=>!x.home||!x.away||!x.pick||!Number.isFinite(x.odds)||x.odds<1)||actualValue!==null&&(!actual.i.value.trim()||!Number.isFinite(actualValue)||actualValue<0)){status('Kontrollér indsats, udbetaling, hold, spilvalg og odds. Ved afsluttet kupon skal du angive faktisk udbetaling.',true);return}
   const payload={member_id:owner(),season_id:dbSeason.id,round_number:Number(round.i.value),stake:s,potential_return:p,selections,status:state.i.value,actual_return:actualValue};
   const v=version;busy=true;save.disabled=true;status('Gemmer…');
   try{
    const query=editing?supabaseClient.from('ok_admin_coupons').update(payload).eq('id',editing).eq('member_id',owner()):supabaseClient.from('ok_admin_coupons').insert(payload);
    const {data,error}=await query.select('id');if(error||!data?.length)throw error||new Error('Gemning blev ikke bekræftet.');
    if(v===version&&valid()){form.hidden=true;form.replaceChildren();form._draft=null;releaseImage();await load(v);status('Kupon gemt!')}
   }catch(e){if(v===version)status('Kunne ikke gemme: '+e.message,true)}finally{if(v===version){busy=false;save.disabled=false}}
  },'btn green');
  form.append(node('h3','',row?'Ret kupon':'Ny kupon'),node('div','small','Billedet aflæses på din enhed. Kun de godkendte oplysninger gemmes.'),upload,img,scan,raw,make('div',[round.l,stake.l,payout.l,state.l,actual.l],'okCouponGrid'),matchHost,btn('+ Tilføj kamp',()=>add()),make('div',[btn('Annuller',()=>{if(busy)return;releaseImage();form.hidden=true;form.replaceChildren();form._draft=null;status('')}),save],'okCouponActions'));
  form.scrollIntoView({block:'nearest'});
 }
 window.okAdminCoupons={open:show,close:clear};
 new MutationObserver(()=>{if(!root.closest('.overlay')?.classList.contains('open')||!admin())clear()}).observe(root.closest('.overlay'),{attributes:true,attributeFilter:['class']});
})();
