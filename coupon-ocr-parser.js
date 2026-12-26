(() => {
 'use strict';
 // Parse only explicitly labelled amounts. Never use account balance, odds or cash-out offer.
 function parseCouponAmounts(raw) {
  const text=String(raw||'').replace(/\r/g,'').replace(/\u00a0/g,' ');
  const cash='(\\d{1,3}(?:[. ]\\d{3})*,\\d{2}|\\d+[,.]\\d{2}|\\d+)\\s*(?:kr\\.?|DKK)';
  const normalize=s=>s?String(s).replace(/\s/g,''):'';
  // Bet365 may show the total followed by a boost breakdown. Read the total, never the boost or cash-out offer.
  const boost='(?:\\s+inkl\\.?\\s*'+cash.replace('(\\d','(?:\\d')+'\\s+(?:Kombi[- ]?)?Boost)?';
  const payoutLabel='(?:Mulig|Potentiel|Forventet|Samlet)\\s+(?:Gevinst|Udbetaling)|Gevinst|Udbetaling';
  const combined=text.match(new RegExp('Indsats\\s+(?:'+payoutLabel+')\\s*[:\\-]?\\s*'+cash+'\\s+'+cash,'i'));
  if(combined)return {stake:normalize(combined[1]),payout:normalize(combined[2])};
  function next(label,suffix=''){
   const lines=text.split('\n').map(l=>l.trim()).filter(Boolean);
   for(let i=0;i<lines.length;i++){
    const m=lines[i].match(new RegExp('^(?:'+label+')\\s*[:\\-]?\\s*(?:'+cash+suffix+')?\\s*$','i'));
    if(!m)continue;
    if(m[1])return normalize(m[1]);
    const n=lines[i+1]?.match(new RegExp('^'+cash+suffix+'\\s*$','i'));
    if(n)return normalize(n[1]);
   }
   return '';
  }
  const header=text.match(new RegExp('^\\s*'+cash+'\\s*(?:\\d+[- ]?linger|single|enkeltspil)\\b','im'));
  return {stake:next('Indsats|Spillet beløb|Beløb')||normalize(header?.[1]),payout:next(payoutLabel,boost)};
 }
 if(typeof module!=='undefined'&&module.exports){module.exports={parseCouponAmounts};return}
 window.okParseCouponAmounts=parseCouponAmounts;
})();
