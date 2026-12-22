// Smart Review: in-memory field verification, independent of financial reconciliation.
const BillocateReview=(()=>{
 'use strict';
 const THRESHOLD=.90; // Experimental signal, not a calibrated probability of correctness.
 const baseParse=parseReceipt,baseApply=applyReceipt,baseRender=render,baseDraft=draftSnapshot,baseValid=validDraft;
 const baseRestore=$('restoreDraft').onclick,baseClear=BillocateEvidence.clear,baseDrawPhotos=drawPhotos;
 const tr=(es,en)=>document.documentElement.lang==='en'?en:es;
 let state=null,scanCandidate=false;
 const markScan=()=>{scanCandidate=true;};
 const clearScan=()=>{scanCandidate=false;};
 // Predictions are scoped to the original photo and exact text offsets. A missing
 // model or an incomplete map cannot certify a receipt.
 const predictions=new WeakMap();
 function classify(bundle){
  if(!bundle||typeof BillocateBLC==='undefined'||typeof BillocateWeights==='undefined')return null;
  if(predictions.has(bundle))return predictions.get(bundle);
  try{
   const pages=new Map(),lines=new Map();
   for(const match of bundle.text.matchAll(/[^\n]+/g)){
    const start=match.index,end=start+match[0].length,box=BillocateEvidence.span(bundle,start,end);
    if(!box){if(/\d[.,]\d{2}/.test(match[0]))lines.set(start,null);continue;}
    if(!pages.has(box.photoIndex))pages.set(box.photoIndex,[]);
    pages.get(box.photoIndex).push({...box,conf:box.meanConf,start,end});
   }
   for(const [i,rows] of pages){
    const photo=bundle.photos[i];if(!photo)return null;
    const results=BillocateBLC.predict(BillocateWeights,rows,photo.width,photo.height);
    rows.forEach((row,j)=>{
     const {label,p}=results[j];
     if(!Number.isFinite(p)||p<0||p>1||!label)throw Error('Invalid classification');
     lines.set(row.start,{...row,label,p});
    });
   }
   if(!pages.size)return null;
   predictions.set(bundle,lines);return lines;
  }catch{return null;}
 }
 function balances(p,requireSub=true){
  if(!p?.items.length||p.formatChoices||!Number.isSafeInteger(p.total)||p.total<=0||
     p.fees.some(f=>f.type!=='fixed'||!Number.isSafeInteger(f.value)))return false;
  const net=p.items.reduce((s,x)=>s+x.price,0);
  return (net===p.sub||(!requireSub&&p.sub===null))&&
   net+p.tax+p.tip+p.fees.reduce((s,x)=>s+x.value,0)===p.total;
 }
 function sourceRoles(p){
  const roles=new Map(),t=p.sourceTrace;
  function add(field,role){
   for(const rec of field?.records||[]){
    for(const row of rec.rows||[]){
     if(rec.token&&!(rec.token.start>=row.start&&rec.token.end<=row.end))continue;
     roles.set(row.start,{role,end:row.end});
    }
   }
  }
  t?.items.forEach((x,i)=>add(x.price,'ITEM'));
  t?.fees.forEach((x,i)=>add(x,p.fees[i].value<0?'DISCOUNT':'FEE'));
  for(const [k,label] of Object.entries({tax:'TAX',tip:'TIP',sub:'SUBTOTAL',total:'TOTAL'}))add(t?.[k],label);
  return roles;
 }
 // Only fill empty summary slots from unassigned, unambiguous printed tokens.
 // No re-pricing, reassignment of products or inference of a missing amount.
 function recoverSummary(p,bundle){
  const t=p.sourceTrace,lines=classify(bundle);
  if(!t||!lines||p.formatChoices||balances(p))return;
  const used=sourceRoles(p),fills=new Map();
  for(const row of lines.values()){
   if(!row||row.p<.90||used.has(row.start))continue;
   const k=({TOTAL:'total',SUBTOTAL:'sub',TAX:'tax',TIP:'tip'})[row.label];
   if(!k||t[k]?.records.length||p[k]!==null&&p[k]!==0)continue;
   const text=row.text.trim();
   if(!p.notes.some(n=>n==='Línea sin clasificar: '+text||n==='Línea con importe sin clasificar: '+text))continue;
   if(isTipGuide(text)||isTipGuideRow(text)||/\b(?:suggested|recommended|optional|change|cash|payment|tendered|sugerida)\b/i.test(text))continue;
   const m=/(?:^|\s)\$?(\d{1,6}[.,]\d{2})\s*$/.exec(row.text);
   if(!m||/\d[.,]\d{2}/.test(row.text.slice(0,m.index)))continue;
   let a;try{a=extractAmount(text);}catch{continue;}
   if(!a||a.uncertain||a.alternative||a.value<=0||a.value!==Number(m[1].replace(/[.,]/,'')))continue;
   if(fills.has(k))return;
   const start=row.start+m.index+m[0].indexOf(m[1]),token={start,end:start+m[1].length};
   fills.set(k,{value:a.value,text,record:{token,expected:a.value,rows:[{start:row.start,end:row.end}]}});
  }
  if(!fills.size)return;
  const trial={...p};
  for(const [key,x] of fills)trial[key]=x.value;
  if(p.paymentTotal!==undefined&&trial.total!==p.paymentTotal)return;
  if(!balances(trial)||!['sub','total'].every(k=>t[k]?.direct||fills.has(k)))return;
  for(const [k,x] of fills){
   if(k==='total'&&p.paymentTotal===x.value)delete p.paymentTotal;
   p[k]=x.value;t[k]={value:x.value,direct:true,records:[x.record]};
   p.notes=p.notes.filter(n=>n!=='Línea sin clasificar: '+x.text&&n!=='Línea con importe sin clasificar: '+x.text&&
    !(k==='total'&&n==='No se detectó total impreso.')&&!(k==='sub'&&n==='No se detectó subtotal impreso.'));
  }
 }
 function lineAlerts(p,bundle){
  const flagged=new Map(),lines=classify(bundle);
  if(lines)p.sourceTrace?.items.forEach(({price},i)=>{
   if(!(price?.value>0))return;
   price.records?.some(rec=>rec.rows?.some(r=>{
    const x=lines.get(r.start);
    if(!x||x.end!==r.end||!rec.token||rec.token.start<r.start||rec.token.end>r.end)return false;
    // A fee label plus an explicit charge suffix warrants review even below
    // the general confidence threshold. Preserve the price and allocation.
    const prefix=bundle.text.slice(r.start,rec.token.start).trim();
    const fee=x.label==='FEE'&&/\b(?:charge|fee|surcharge|cargo|recargo|comisi[oó]n)\s*[:$-]*$/i.test(prefix);
    if(!fee&&(x.label==='ITEM'||x.p<.8))return false;
    flagged.set(i,x.label);return true;
   }));
  });
  return flagged;
 }
 function verified(p,bundle){
  const t=p?.sourceTrace;
  if(!t?.sub?.direct||!t.total?.direct||!balances(p))return false;
  const lines=classify(bundle);if(!lines)return false;
  const roles=sourceRoles(p);
  for(const [start,x] of lines){
   if(!x)return false;
   const role=roles.get(start);
   if(x.p<.8||!role&&!/\d[.,]\d{2}/.test(x.text))continue;
   if(role){if(role.end!==x.end||role.role!==x.label)return false;}
   else if(!['PAYMENT','OTHER','HEADER','ITEM_DETAIL'].includes(x.label))return false;
  }
  return [...roles.keys()].every(k=>lines.has(k));
 }
// A second layout gives two adjacent prices to other names. One of the names
// is a standalone unpriced line in the primary layout. Ask for one review.
function displacedOrphan(p,bundle){
 if(!bundle?.associationRisk||!bundle.altText||!p?.items?.length)return false;
 const norm=t=>t.trim().toLowerCase().replace(/\s+/g,' ').replace(/^\d+\s+/,'');
 const lines=bundle.text.split('\n').map(norm);
 const name=t=>/^[\p{L} '&-]{3,}$/u.test(t)&&!/(?:sub\s*total|total|tax|tip|gratuity|change|payment|balance|cash|amount|discount)/iu.test(t);
 const parsed=p.items.map(v=>norm(v.name));
 let last=null;
 for(const line of bundle.altText.split('\n')){
  const m=/^(.+?)\s+\$?(\d+)[.,](\d\d)$/.exec(line.trim());
  if(!m){last=null;continue;}
  const label=norm(m[1]),price=Number(m[2])*100+Number(m[3]);
  const k=p.items.findIndex(v=>v.price===price);
  if(k<0||!name(label)||label===parsed[k]||!price){last=null;continue;}
  const following=lines[lines.indexOf(label)+1]||'';
  const orphan=name(following)&&!parsed.includes(following)&&!parsed.includes(label)&&lines.filter(l=>l===label).length===1;
  const next=parsed[k+1]===label&&p.items[k+1]?.price!==price;
  if(last&&last.k+1===k&&last.price!==price&&last.label!==label&&
    (last.next&&orphan))return true;
  last={k,price,label,orphan,next};
 }
 return false;
}

// A price on its own line sits between two plausible labels. Require an
// unused, independently recognized product immediately after the price.
// A balanced total cannot establish that each price belongs to the printed name.
// Review only. Require an unmatched product with competing price evidence.
// Review only. Require competing evidence spanning more than one item.
// A dispute is a reason to review, never an instruction to replace a charge.
// Every new geometric/derived interpretation is advisory. Even agreement
// with the primary reader can hide the same truncated name in both readings.
// Require one whole-receipt check, without altering the imported fields.
function conflict16(p,b){
 const path=b?.path14;
 return !!(p&&Array.isArray(p.items)&&Array.isArray(path)&&path.length&&path.every(e=>e.proof16===true));
}

// Name fragments are a second reading, not an automatic replacement.
// Even if legacy OCR agrees, require one complete review on the original photo.
function conflict17(p,b){
 return !!(p&&Array.isArray(p.items)&&Array.isArray(b?.path14)&&b.path14.some(e=>e.proofName17===true));
}

function conflict14(p,b){
 const path=b?.path14,items=p?.items;
 if(!b?.associationRisk||!Array.isArray(path)||path.some(e=>e.proof16===true)||!items||path.length!==items.length||path.length<2)return [];
 const norm=t=>t.toLowerCase().normalize('NFKD').replace(/^\d+\s+/,'').replace(/[^\p{L}\d]/gu,'');
 const names=items.map(x=>norm(x.name)),targets=path.map(x=>norm(x.text));
 if(path.some((e,i)=>e.price!==items[i].price||e.start<path[i-1]?.end||!names[i]||!targets[i]))return [];
 const conflicts=[];
 for(let i=0;i<items.length;i++){
  const e=path[i],a=names[i],z=targets[i];
  // Close competing complete assignments can agree with the parser for the wrong reason.
  if(e.margin<=4&&e.score<=1.5){conflicts.push(i);continue}
  if(a===z||a.length<3||z.length<3)continue;
  const partial=a.includes(z)||z.includes(a);
  if(!partial||(e.end-e.start===2&&e.score < -3))conflicts.push(i);
 }
 return conflicts;
}

function chainConflict13(p,b){
 const rows=b?.role8,items=p?.items;
 if(!b?.associationRisk||!Array.isArray(rows)||!Array.isArray(items)||items.length<2||rows.length>140)return '';
 const key=t=>t.trim().toLowerCase().replace(/^\d+\s+/,'').replace(/^[+*-]\s*/,'').replace(/\s+/g,' ');
 const names=items.map(x=>key(x.name)),labels=rows.map(x=>key(x.text));
 const unique=(xs,x)=>xs.indexOf(x)>=0&&xs.indexOf(x)===xs.lastIndexOf(x);
 const prices=items.map(x=>x.price);
 const alt=new Set((b.altText||'').split('\n').map(key));
 const backed=(r,v)=>r.support?.some(s=>s.price===v&&s.score>=.5);
 const unused=j=>unique(labels,labels[j])&&!names.includes(labels[j])&&labels[j].length>=3&&
   !['summary','header'].includes(rows[j].role);
 const section=/^(?:from the .+|main courses?|sides|plates|desserts|appetizers|entrees|drinks|.+ (?:menu|drinks|plates))$/;
 const modifier=/^(?:on (?:the )?side|medium rare|well done|no .+|without .+|hold .+|less .+|light .+|.+ aside|sin .+)$/;
 for(let i=0;i<items.length-1;i++){
  const word=names[i],v=prices[i],j=labels.indexOf(word);
  if(j<1||!unique(names,word)||!unique(labels,word))continue;
  // Two apparent charges on a section and an instruction, each followed by an unused label.
  if(!i&&j<=3&&section.test(word)&&rows[j].text===rows[j].text.toUpperCase()&&
     unused(j+1)&&labels[j+2]===names[1]&&/^(?:add|extra|side|no|hold|light)\s/.test(names[1])&&
     unused(j+3)&&rows[j+4]?.role==='header'&&rows[j+4].score>=.8&&
     labels[j+5]===names[2]&&rows[j+5]?.role==='product'&&backed(rows[j+5],prices[2])&&
     prices[0]!==prices[1]&&backed(rows[j+1],prices[0])&&rows[j+3].support?.some(s=>s.price===prices[1]&&s.score>=.25))return 'section';
  // A wrapped product can leave a second fragment assigned to the next charge.
  if(i>0&&rows[j].role==='continuation'&&rows[j].score>=.6&&
     rows[j-1]?.role==='continuation'&&rows[j-1].gridPrice===prices[i-1]&&
     labels[j-2]===names[i-1]&&unused(j+1)&&rows[j+1].role==='product'&&
     rows[j+1].score>=.9&&rows[j+1].gridPrice===v&&backed(rows[j+1],v)&&
     unique(prices,v)&&rows[j].gridPrice!==v&&labels[j+2]===names[i+1]&&
     rows[j+2]?.gridPrice===prices[i+1])return 'wrapped';
  if(!modifier.test(word)&&!(rows[j].role==='modifier'&&rows[j].score>=.8))continue;
  let spatial=0,alternate=0;
  for(let n=0;n<items.length-i;n++){
   const r=rows[j+n+1],v=prices[i+n],dest=labels[j+n+1];
   if(!r||r.role!=='product'||r.score<.75||!unique(labels,dest)||!unique(prices,v)||!(v>0))break;
   const money=(v/100).toFixed(2);
   if(backed(r,v))spatial++;
   if(alt.has(dest+' '+money)||alt.has(dest+' $'+money))alternate++;
   if(unused(j+n+1)){
    if(n>=1&&(spatial===n+1||alternate===n+1))return 'sequence';
    break;
   }
   if(names[i+n+1]!==dest||!unique(names,dest))break;
  }
 }
 return '';
}

function nameConflict12(p,b){
 if(!b?.associationRisk||!p?.items?.length||!b.role8?.length||!b.text)return '';
 const norm=s=>s.trim().toLowerCase().replace(/^\d+\s+/,'').replace(/^[+*-]\s*/,'').replace(/\s+/g,' ');
 const rows=b.role8,keys=rows.map(r=>norm(r.text)),names=p.items.map(x=>norm(x.name));
 const unique=(a,k)=>a.indexOf(k)>=0&&a.indexOf(k)===a.lastIndexOf(k);
 const unused=r=>r?.role==='product'&&unique(keys,keys[r.index])&&!names.includes(keys[r.index]);
 const support=(r,v)=>r.support?.some(a=>a.price===v&&a.score>=.5);
 for(let i=0;i<names.length;i++){
  const k=names[i],v=p.items[i].price;
  if(!v||!unique(names,k))continue;
  // Headers can repeat even when a dish is unique. Require independent layout evidence.
  if(i===0&&/^(?:from the .+|plates|drinks|sides|entrees|main courses?|desserts|.+ (?:menu|drinks|plates))$/.test(k)){
   const h=keys.indexOf(k),next=rows[h+1],tail=rows[h+2];
   if(h>=1&&h<=3&&next?.role==='product'){
    const repeated=rows.some(t=>t.index>h&&keys[t.index]===k&&t.role==='header'&&t.score>.75);
    const secondHeader=rows.some(t=>t.index>h&&t.role==='header'&&names.includes(keys[t.index])&&unused(rows[t.index+1])&&support(rows[t.index+1],p.items[names.indexOf(keys[t.index])].price));
    const split=unused(next)&&tail?.role==='continuation'&&!names.includes(keys[h+2])&&tail.score>=.6&&next.score>=.7;
    const displaced=unused(next)&&/^(?:no |hold |on the side|without )/.test(names[1]||'')&&names[1]===keys[h+2]&&rows[h+3]&&!names.includes(keys[h+3])&&rows[h+3].gridPrice===p.items[2]?.price&&rows[h+4]?.role==='product'&&keys[h+4]===names[2]&&support(rows[h+4],p.items[2]?.price);
    if(repeated||secondHeader||split||displaced)return 'sectionEvidence';
   }
  }
  if(!unique(keys,k))continue;
  const j=keys.indexOf(k),a=rows[j],n=rows[j+1],z=rows[j+2];
  if(!n||n.role!=='product')continue;
  const w2=p.items[i+1]?.price;
  if(a.role==='continuation'&&a.score>=.5&&i>0&&names[i-1]===keys[j-1]&&unused(n)&&n.score>.9&&
     w2&&n.gridPrice===w2&&a.gridPrice===v&&z&&keys[j+2]===names[i+1]&&support(z,w2))return 'splitChain';
  if(a.role==='continuation'&&a.score>=.6&&!k.includes(' ')&&n.score>=.8&&keys[j+1]===names[i+1]&&
     z&&!names.includes(keys[j+2])&&keys[j+2].includes(' ')&&w2&&w2!==v&&!n.gridPrice&&!a.gridPrice&&
     support(n,w2)&&support(a,v)&&((rows[j-1]?.role==='continuation'&&names[i-1]===keys[j-1])||support(z,w2)))return 'cascade';
  if(a.role==='modifier'&&a.score>=.8&&unused(n)&&n.score>=.9&&support(n,v)&&!support(a,v)&&
     /^(?:less|no|hold|without|light|sin)\s/.test(k)&&p.items.filter(x=>x.price===v).length===1)return 'alternative';
  if(a.gridPrice===v)continue;
  if(!i&&a.role==='header'&&a.score>=.65&&unused(n)&&a.text===a.text.toUpperCase()&&/\s/.test(k)){
   const amount=(v/100).toFixed(2);
   const lines=b.text.split('\n').map(norm);
   const split=lines.some((line,t)=>line===k&&[amount,'$'+amount].includes(lines[t+1])&&lines[t+2]===keys[j+1]);
   const alt=(b.altText||'').split('\n').map(norm).some(line=>[keys[j+1]+' '+amount,keys[j+1]+' $'+amount].includes(line));
   if(split&&(alt||support(n,v)&&n.score>=.8))return 'heading';
  }
  if(a.role!=='modifier'||n.score<.85||p.items.filter(x=>x.price===v).length!==1)continue;
  if(unused(n)&&a.score>=.6&&support(n,v)&&(!n.gridPrice||n.gridPrice===v))return 'modifier';
  const w=p.items[i+1]?.price;
  if(/^(no|hold|without|sin)\s/.test(k)&&names[i+1]===keys[j+1]&&w&&v!==w&&
     unused(z)&&z.score>=.85&&!n.gridPrice&&!z.gridPrice&&support(z,w)&&
     p.items.filter(x=>x.price===w).length===1)return 'chain';
 }
 return '';
}

function nameConflict11(p,b){
 if(!b?.associationRisk||!Array.isArray(b.role8)||!p?.items?.length)return '';
 const norm=t=>t.trim().toLowerCase().replace(/^\d+\s+/,'').replace(/^[+*-]\s*/,'').replace(/\s+/g,' ');
 const rows=b.role8,keys=rows.map(r=>norm(r.text)),labels=p.items.map(x=>norm(x.name));
 const raw=b.text.split('\n').map(t=>t.trim().toLowerCase().replace(/\s+/g,' '));
 const alt=(b.altText||'').split('\n').map(norm);
 const unused=r=>r&&!labels.includes(keys[r.index])&&r.role!=='summary'&&keys[r.index].length>=3;
 const section=/^(?:sides|drinks|appetizers|entrees|desserts|specials|beverages|breakfast|lunch|dinner|from the .+|.+ (?:drinks|plates|specials|menu|entrees|beverages))$/;
 for(let i=0;i<labels.length;i++){
  const word=labels[i],price=p.items[i].price;
  if(!price||word.length<3||labels.indexOf(word)!==labels.lastIndexOf(word))continue;
  const amount=(price/100).toFixed(2);
  for(const r of rows){
   if(keys[r.index]!==word)continue;
   const prev=rows[r.index-1],next=rows[r.index+1],after=rows[r.index+2];
   const detached=raw.some((s,j)=>norm(s)===word&&[amount,'$'+amount].includes(raw[j+1])&&next&&norm((raw[j+2]||'').replace(/\s+\$?\d+[.,]\d\d$/,''))===keys[next.index]);
   const other=next&&alt.some(x=>[keys[next.index]+' '+amount,keys[next.index]+' $'+amount].includes(x));
   if(i===0&&section.test(word)&&next?.role==='product'&&
      ((detached&&r.role==='header'&&r.score>=.7&&next.score>=.85)||
       (other&&unused(next)&&after&&labels[1]===keys[after.index]&&alt.some(x=>x.startsWith((keys[after.index+1]||'')+' ')&&Number(x.split(' ').at(-1).replace(/\D/g,''))===p.items[1].price))))return 'section';
   if(detached&&unused(next)&&next.role==='product'&&next.score>=.8&&r.role==='modifier'&&r.score>=.8&&r.gridPrice!==price)return 'modifier';
   if(unused(prev)&&prev.role==='product'&&prev.gridPrice===price&&r.gridPrice!==price&&
      (keys.indexOf(word)!==keys.lastIndexOf(word)||r.gridPrice===p.items[i+1]?.price&&r.gridPrice>0&&after&&next&&keys[next.index]===labels[i+1]))return 'offset';
  }
 }
 return '';
}

function detachedConflict9(p,bundle){
 if(!bundle?.associationRisk||!Array.isArray(bundle.role8))return false;
 const norm=t=>t.toLowerCase().trim().replace(/^\d+\s+(?=\p{L})/u,'').replace(/^[+*-]\s*/,'').replace(/\s+/g,' ');
 const lines=bundle.text.split('\n').map(norm),labels=p.items.map(x=>norm(x.name));
 const unique=t=>{
  const matches=bundle.role8.filter(r=>norm(r.text)===t);
  return matches.length===1?matches[0]:null;
 };
 for(let i=1;i<lines.length-1;i++){
  const m=/^\$?(\d+)[.,](\d\d)$/.exec(lines[i]);if(!m)continue;
  const price=100*Number(m[1])+Number(m[2]),left=lines[i-1],right=lines[i+1];
  const k=labels.indexOf(left),a=unique(left),b=unique(right);
  if(!a||!b||k<0||labels.includes(right)||!price||p.items[k].price!==price||p.items.filter(x=>x.price===price).length!==1)continue;
  if(b.role!=='product'||right.length<3||b.index!==a.index+1)continue;
  const weight=r=>r.support.find(v=>v.price===price)?.score||0;
  const sharedEvidence=weight(b)>.5&&weight(b)>2*weight(a)&&a.score>.8&&b.score>.8;
  if(b.score<.90&&!sharedEvidence)continue;
  if(a.role==='continuation'&&k>0&&norm(bundle.role8[a.index-1]?.text||'')===labels[k-1])return true;
  if(a.role==='modifier'&&/^(?:no |without |sin |hold )/.test(left)&&a.support.every(v=>v.price!==price||v.score<.8))return true;
 }
 return false;
}

function roleConflict8(p,bundle){
 if(!bundle?.associationRisk||!Array.isArray(bundle.role8)||!p?.items?.length)return false;
 const norm=s=>s.trim().toLowerCase().replace(/^\d+\s+/,'').replace(/^[+*-]\s*/,'').replace(/\s+/g,' ');
 const alt=(bundle.altText||'').split('\n').map(norm);
 const labels=p.items.map(x=>norm(x.name));
 const lookup=new Map();
 for(const v of bundle.role8){
  const k=norm(v.text);
  lookup.set(k,lookup.has(k)?null:v);
 }
 for(let i=0;i<labels.length;i++){
  const name=labels[i],row=lookup.get(name),price=p.items[i].price;
  if(!price||row?.gridPrice===price||!row?.suspect||name.length<3||labels.indexOf(name)!==labels.lastIndexOf(name))continue;
  if(p.items.filter(x=>x.price===price).length!==1)continue;
  if(row.role==='continuation'){
   const head=bundle.role8[row.index-1];
   if(!head||head.role!=='product'||head.score<.90||i===0||labels[i-1]!==norm(head.text))continue;
  }
  const amount=(price/100).toFixed(2);
  const other=bundle.role8.find(r=>{
   const n=norm(r.text);
   if(n===name||n.length<3||lookup.get(n)!==r||r.role!=='product'||r.score<.60||Math.abs(r.index-row.index)>2)return false;
   if(labels.includes(n)&&labels[i+1]!==n&&labels[i-1]!==n)return false;
   return (r.gridPrice===price&&r.score>=.9)||r.support.some(v=>v.price===price&&v.score>=.8)||alt.some(t=>t===n+' '+amount||t===n+' $'+amount);
  });
  if(other)return true;
 }
 return false;
}
function nameHint8(s,gk,label){
 if(!s?.scan6||!s.bundle?.role8||s.scan6!==JSON.stringify(baseDraft())||
    s.bundle!==BillocateEvidence.get($('raw').value)||[...s.fields.values()].some(f=>f.editing))return '';
 return nameHint8ForScan(s.bundle,[...s.groups.values()],label);
}
function nameHint8ForScan(bundle,items,label){
 const norm=t=>t.trim().toLowerCase().replace(/^\d+\s+/,'').replace(/\s+/g,' ');
 const names=items.map(g=>norm(g.name||''));
 if(names.filter(n=>n===norm(label)).length!==1)return '';
 const roles=bundle.role8,found=roles.filter(v=>norm(v.text)===norm(label));
 if(found.length!==1)return '';
 const p=found[0],before=p.role==='continuation',q=roles[p.index+(before?-1:1)];
 if(!q||!Number.isFinite(p.score)||!Number.isFinite(q.score)||Math.min(p.score,q.score)<.9||p.role!==(before?'continuation':'product')||q.role!==(before?'product':'continuation'))return '';
 if(names.includes(norm(q.text))||roles.filter(v=>norm(v.text)===norm(q.text)).length!==1)return '';
 const lines=bundle.text.split('\n').map(norm);
 const j=lines.indexOf(norm(q.text)),other=lines[j+(before?1:-1)];
 if(j<0||!other||!other.startsWith(norm(label)+' ')||!/^\$?\d+[.,]\d\d$/.test(other.slice(norm(label).length+1)))return '';
 const full=(before?[q,p]:[p,q]).map(v=>v.text.trim()).join(' ').replace(/^\d+\s+/,'');
 return /^[\p{L} '&-]{3,64}$/u.test(full)?full:'';
}

function shiftedChain(p,bundle){
 if(!bundle?.altText||!Array.isArray(bundle.links6)||!p?.items||!balances(p,false))return false;
 const key=s=>s.toLowerCase().replace(/\s+/g,' ').trim();
 const lines=new Set(bundle.altText.split('\n').map(key));
 const names=p.items.map(it=>key(it.name));
 const supports=(i,delta)=>{
  const name=names[i],value=p.items[i+delta].price;
  if(value===p.items[i].price||!value||names.indexOf(name)!==names.lastIndexOf(name))return false;
  return bundle.links6.some(([label,token])=>key(label)===name&&Number(token.replace(/\D/g,''))===value&&lines.has(key(label+' '+token)));
 };
 for(let i=1;i<p.items.length-1;i++){
  if(supports(i,-1)&&supports(i+1,-1)||supports(i,1)&&supports(i-1,1))return true;
 }
 return false;
}

 function competingReading(p,bundle){
  if(!bundle?.altText||!balances(p,false))return false;
  let alt;try{alt=baseParse(bundle.altText);}catch{return false;}
  if(!balances(alt,false))return false;
  // A shift can leave the sequence of numbers unchanged but charge a different dish.
  const amounts=x=>JSON.stringify([x.items.map(i=>[normalize(i.name).replace(/\s+/g,' ').trim(),i.price]),x.tax,x.tip,x.fees.map(f=>[f.name,f.value]),x.total]);
  return amounts(p)!==amounts(alt);
 }
 // Flag an ambiguous name without changing the printed price or guessing a word.
 function uncertainLabel(row,lines){
  if(/^0\p{Ll}{3,}/u.test(row.name))return true;
  const fragment=s=>/^[A-Z][a-z]{2,}$/.test(s)&&!/^(?:Plain|Toasted|Grilled|Fried|Steamed|Roasted|Chilled|Extra|Regular|Small|Medium|Large|Combo|Sides?|Specials?|Drinks?|Desserts?|Subtotal|Total|Tax|Cash|Change|Tip|Payment|Menu|Sauce|Hot|Cold|Toppings?)$/i.test(s);
  const price=/^\$?\d+[.,]\d\d$/;
  return lines.some((s,i)=>{
   if(s===row.name&&price.test(lines[i+1])&&/^[A-Z]{3,}$/.test(lines[i-1]||'')&&
      !/^(?:SIDES?|STARTERS?|TOASTED|GRILLED|FRIED|STEAMED|ROASTED|CHILLED|SPECIALS?|DRINKS?|DESSERTS?|MENU|MAINS?|ENTREES?|SALADS?|APPETIZERS?)$/.test(lines[i-1]))return true;
   if(!s.startsWith(row.name+' ')||!price.test(s.slice(row.name.length+1))||!fragment(lines[i+1]))return false;
   return /\s\$?\d+[.,]\d\d$/.test(lines[i+2]||'')&&!lines.some(t=>t.startsWith(lines[i+1]+' '));
  });
 }
 function localDoubt(bundle,trace,row){
  const range=trace?.price?.records?.[0]?.rows?.[0];
  if(!range||!bundle)return {};
  const text=bundle.text,prev=text.slice(text.lastIndexOf('\n',range.start-2)+1,range.start).trim();
  const next=text.slice(range.end+1).split('\n',1)[0]||'';
  const unit=/^\s*(\d{1,2})\s*[@×x]\s*\$?(\d+)[.,](\d{2})\s*\//i.exec(next);
  if(unit&&+unit[1]!==row.qty&&+unit[1]*(100*unit[2]+Number(unit[3]))===row.price)return {units:true};
  if(row.price>0&&/^\d{1,2}\s+\p{L}.*[,]$/u.test(prev)&&!/[.,]\d{2}/.test(prev)&&
    /^\s*\d{1,2}\s+\p{L}.*,/u.test(text.slice(range.start,range.end)))return {wrapped:true};
  return {};
 }
// Summarize a disagreement between two readings without treating either as truth.
// Only for already mandatory whole-receipt checks; never suppress an alert.
function pathDiff19(p,b){
 const path=b?.path14,items=p?.items?.filter(e=>e.price>0);
 if(!Array.isArray(path)||!path.length||!items?.length||path.some(e=>!Number.isSafeInteger(e.price)||e.price<=0||typeof e.text!=='string'||e.text.length>100)||items.some(e=>!Number.isSafeInteger(e.price)||typeof e.name!=='string'))return null;
 const possibleSum=path.reduce((n,e)=>n+e.price,0),importedSum=items.reduce((n,e)=>n+e.price,0);
 if(!Number.isSafeInteger(possibleSum)||!Number.isSafeInteger(importedSum))return null;
 if(!Number.isSafeInteger(p.sub)||p.sub<=0||possibleSum!==p.sub){
  // Without an agreeing subtotal, compare sums only if every proposed item
  // came from an explicit L16+ proof; do not claim either sum is correct.
  return path.every(e=>e.proof16===true)&&possibleSum!==importedSum?{kind:'sum',imported:importedSum,possible:possibleSum}:null;
 }
 if(path.length!==items.length)return {kind:'count',imported:items.length,possible:path.length};
 const index=items.findIndex((e,i)=>e.price!==path[i].price);
 if(index>=0)return {kind:'price',index:index+1,imported:items[index].price,possible:path[index].price};
 const clean=t=>t.trim().replace(/^\d{1,3}\s+/,'').replace(/\s+\$\d+[.,]\d\d$/,'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\d]/gu,'');
 const names=items.map((e,i)=>({a:e.name,b:path[i].text,k:clean(e.name),z:clean(path[i].text),i:i+1})).filter(e=>e.k&&e.z&&e.k!==e.z&&e.a.length<=70&&e.b.length<=70&&/\p{L}{2}/u.test(e.b));
 if(!names.length)return null;
 return {kind:'name',index:names[0].i,imported:names[0].a,possible:names[0].b};
}
function moreSpecific19(d,f,s,current,unchanged){
 if(!d?.wholeReceipt||f?.status!=='pending'||!s?.bundle||s.bundle!==current||!unchanged)return '';
 const diff=s.pathDiff19;
 const hits=(s.bundle.path14||[]).filter(e=>typeof e.text==='string'&&e.text.length<=70&&Array.isArray(e.glyphWeak19)&&e.glyphWeak19.length>0&&e.glyphWeak19.length<=3&&e.glyphWeak19.every(i=>Number.isInteger(i)&&i>=0&&i<e.text.length&&/[a-z0-9]/i.test(e.text[i])));
 const glyphs=hits.slice(0,2).map(e=>{
  const chars=[...new Set(e.glyphWeak19.map(i=>e.text[i]))].join(', ');
  return '«'+e.text+'» ('+chars+')';
 }).join('; ');
 const check=tr(' Comprueba la foto; ninguna lectura ha modificado los productos.',' Check the photo; neither reading has changed the imported items.');
 let message='';
 if(diff?.kind==='sum')message=tr('Las lecturas discrepan en la suma de los productos con importe: '+(diff.imported/100).toFixed(2)+' frente a '+(diff.possible/100).toFixed(2)+'.','The readings disagree on the sum of priced items: '+(diff.imported/100).toFixed(2)+' versus '+(diff.possible/100).toFixed(2)+'.');
 if(diff?.kind==='count')message=tr('Las lecturas discrepan en la cantidad de líneas con importe: '+diff.imported+' importadas frente a '+diff.possible+' posibles.','The readings disagree on the number of priced lines: '+diff.imported+' imported versus '+diff.possible+' possible.');
 if(diff?.kind==='price')message=tr('Las lecturas discrepan en el importe de la línea '+diff.index+': '+(diff.imported/100).toFixed(2)+' frente a '+(diff.possible/100).toFixed(2)+'.','The readings disagree on the amount of line '+diff.index+': '+(diff.imported/100).toFixed(2)+' versus '+(diff.possible/100).toFixed(2)+'.');
 if(diff?.kind==='name')message=tr('Posible diferencia en el nombre de la línea '+diff.index+': «'+diff.imported+'» frente a «'+diff.possible+'».','Possible name difference on line '+diff.index+': “'+diff.imported+'” versus “'+diff.possible+'”.');
 if(glyphs)message+=(message?' ':'')+tr('Caracteres de lectura dudosa: '+glyphs+'.','Uncertain OCR characters: '+glyphs+'.');

 return message?message+check:'';
}

// A printed two-fragment item name can be truncated while the amounts reconcile.
// Require an exact positive price sequence and an independently solved path
// with a strong margin. Do not turn common standalone modifiers into warnings.
function missingFragment19(p,b,delta){
 if(delta?.kind!=='name'||!Array.isArray(b?.role8)||!Array.isArray(b?.path14))return false;
 const e=b.path14[delta.index-1];
 if(!e||!Number.isInteger(e.start)||!Number.isInteger(e.end)||e.end!==e.start+2||!Number.isFinite(e.margin)||e.margin<4||e.proof16||e.proofName17)return false;
 const [a,z]=b.role8.slice(e.start,e.end);
 if(!a||!z||a.role!=='product'||z.role!=='continuation'||!a.text||!z.text)return false;
 const key=t=>String(t||'').trim().replace(/^\d{1,3}\s+/,'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\d]/gu,'');
 const x=key(a.text),y=key(z.text),imported=key(delta.imported);
 if(x.length<2||y.length<2||key(e.text)!==x+y||key(delta.possible)!==x+y||!(imported===x||imported===y))return false;
 const omitted=imported===x?z.text:a.text;
 if(!/^[\p{L}][\p{L} '&’-]{1,45}$/u.test(omitted.trim())||
 /^(?:no|without|with|extra|add|side|hold|less|sin|con)\b/i.test(omitted.trim())||/^(?:plain|regular|small|medium|large|hot|cold|mild|spicy|unsweetened|sweetened|to go|dine in|normal)$/i.test(omitted.trim()))return false;
 return b.role8.filter(r=>key(r.text)===key(omitted)).length===1;
}

// Explicit printed unit × quantity evidence. A candidate amount is not a
// quantity clue by itself; require exact multiplication and a unique name row.
function printedQuantity20(text,name,price,derived){
 if(typeof text!=='string'||typeof name!=='string'||!Number.isSafeInteger(price)||price<=0)return null;
 const norm=t=>t.trim().replace(/\s+/g,' ').toLowerCase();
 const cents=t=>{const m=/^\$?(\d{1,6})[.,](\d{2})$/.exec(t);return m?+m[1]*100+ +m[2]:null;};
 const rows=text.split('\n').map(x=>x.trim()),hits=[];
 const equal=t=>norm(t.replace(/^(?:[1-9]|[12]\d|30)\s+(?=[\p{L}#])/u,''))===norm(name);
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  // Explicit unit-price, quantity, gross-value table with independently proved net route.
  const gross=/^(.+?)\s+\$?(\d{1,6}[.,]\d{2})\s+[x×]([1-9]|[12]\d|30)\s+\$?(\d{1,6}[.,]\d{2})$/i.exec(row);
  if(derived&&gross&&equal(gross[1])&&cents(gross[2])*+gross[3]===price&&cents(gross[4])>=price)hits.push(+gross[3]);
  // Unit/quantity details on the immediately following physically printed row.
  const last=/^(.+?)\s+\$?(\d{1,6}[.,]\d{2})$/.exec(row);
  const detail=/^([1-9]|[12]\d|30)\s*[@x×]\s*\$?(\d{1,6}[.,]\d{2})(?:\s*\/\s*[\p{L}\d ]{1,15})?$/iu.exec(rows[i+1]||'');
  if(last&&detail&&equal(last[1])&&cents(last[2])===price&&+detail[1]*cents(detail[2])===price)hits.push(+detail[1]);
  // Name-only row immediately followed by explicit quantity, unit and line total.
  const table=/^([1-9]|[12]\d|30)\s+\$?(\d{1,6}[.,]\d{2})\s+\$?(\d{1,6}[.,]\d{2})$/.exec(rows[i+1]||'');
  if(table&&equal(row)&&+table[1]*cents(table[2])===price&&cents(table[3])===price)hits.push(+table[1]);
 }
 return hits.length===1?hits[0]:null;
}
// A complete alternative list is an offer, never an automatic import.
// Do not invent summary amounts or silently discard zero-price items.
// Join independently read summary labels and amounts by their coordinates.
// Product changes require a preview. Recheck the proof before accepting edits.
function spatialSummary(p,b,path,sum){
 if(b?.photos?.length!==1||!Array.isArray(path)||path.length<2||path.length>40||
    p.formatChoices||p.fees.length||p.tip||p.paymentTotal!==undefined||p.proposal20||
    !Number.isSafeInteger(sum)||sum<=0||path.some(e=>!e||e.retry17||!Number.isSafeInteger(e.price)||e.price<=0||typeof e.text!=='string')||balances(p))return null;
 const classified=classify(b);
 if(!classified||classified.size>240)return null;
 const rows=[...classified.values()].filter(Boolean);
 const center=x=>(x.y0+x.y1)/2;
 const anchors=[],amounts=[];
 for(const [i,r] of rows.entries()){
  const raw=b.text.slice(r.start,r.end);
  const match=/^\s*(sub[ -]?total|(?:sales )?tax(?: +1)?|(?:grand )?total(?: due)?)\s*:?\s*(?=\$?\d|$)/i.exec(raw);
  if(match){
   const role=/^sub/i.test(match[1])?'SUBTOTAL':/tax/i.test(match[1])?'TAX':'TOTAL';
   const label=BillocateEvidence.span(b,r.start,r.start+match[0].trimEnd().length);
   if(!label||r.label!==role||r.p<.65)return null;
   anchors.push({role,i,label});
  }
  const m=/(?:^|\s)\$?(\d{1,6}[.,]\d\d)\s*$/.exec(raw);
  if(!m||/\d[.,]\d\d/.test(raw.slice(0,m.index)))continue;
  const start=r.start+m.index+m[0].indexOf(m[1]),box=BillocateEvidence.span(b,start,start+m[1].length);
  if(box&&box.minConf>=.80)amounts.push({i,box,value:Number(m[1].replace(/[.,]/,''))});
 }
 if(anchors.map(x=>x.role).join('/')!=='SUBTOTAL/TAX/TOTAL')return null;
 const [s,t,z]=anchors;
 if(z.i-s.i>6||center(s.label)>=center(t.label)||center(t.label)>=center(z.label))return null;
 const region=rows.slice(Math.max(0,s.i-1),z.i+2);
 if(region.some(r=>/\b(?:tip|gratuity|fee|discount|coupon|service|change|vat|propina)\b/i.test(r.text)))return null;
 const near=({i,label})=>amounts.filter(x=>Math.abs(x.i-i)<=1&&x.box.x0>label.x1&&
  Math.abs(center(x.box)-center(label))<=2.2*Math.max(x.box.y1-x.box.y0,label.y1-label.y0));
 // Do not replace a product list with one that loses a printed count.
 const key=s=>s.toLowerCase().replace(/[^\p{L}0-9]/gu,'');
 for(const r of rows.slice(0,s.i)){
  if(!['ITEM','ITEM_DETAIL'].includes(r.label))continue;
  const m=/^\s*([1-9]|[12]\d|30)\s+([\p{L}][^$]*?)\s*(?:\$?\d+[.,]\d\d)?\s*$/u.exec(r.text);
  if(m&&key(m[2]).length>=3&&!path.some(x=>key(x.text).includes(key(m[2]))))return null;
 }
 const choices=new Map();
 for(const a of near(s))for(const b1 of near(t))for(const c of near(z)){
  if(a.value!==sum||b1.value<=0||a.value+b1.value!==c.value||
     a.i>=b1.i||b1.i>=c.i||center(a.box)>=center(b1.box)||center(b1.box)>=center(c.box))continue;
  const xs=[a,b1,c].map(x=>x.box.x1);
  if(Math.max(...xs)-Math.min(...xs)>0.09*b.photos[0].width)continue;
  if(p.total!==null&&p.total!==c.value)continue;
  if(p.sub===sum&&p.tax===b1.value&&p.total===c.value)continue;
  choices.set(b1.value,{sub:sum,tax:b1.value,total:c.value});
 }
 return choices.size===1?[...choices.values()][0]:null;
}
// A detached quantity must sit to the left of the item on the same line.
// Never infer one unit from a missing number.
function columnQuantity(bundle,name){
 const lines=classify(bundle);if(!lines||lines.size>240)return null;
 const rows=[...lines.values()].filter(Boolean);
 const clean=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
 const explicit=[];
 for(const r of rows){
  const m=/^\s*([1-9]|[12]\d|30)\s+(.+?)\s*$/.exec(r.text);
  if(!m||!['ITEM','ITEM_DETAIL'].includes(r.label)||r.p<.75)continue;
  if(clean(m[2].replace(/\s+\$?\d+[.,]\d\d$/,''))!==clean(name))continue;
  const digit=BillocateEvidence.span(bundle,r.start+r.text.indexOf(m[1]),r.start+r.text.indexOf(m[1])+m[1].length);
  if(digit&&digit.minConf>=.90&&!digit.risk)explicit.push(Number(m[1]));
 }
 if(explicit.length)return explicit.length===1?explicit[0]:null;
 const matches=rows.filter(x=>['ITEM','ITEM_DETAIL'].includes(x.label)&&clean(x.text.replace(/\s+\$?\d+[.,]\d\d\s*$/,' '))===clean(name));
 if(matches.length!==1)return null;
 const row=matches[0],prev=rows[rows.indexOf(row)-1];
 if(!prev||!/^([1-9]|[12]\d|30)$/.test(prev.text.trim())||prev.minConf<.90||prev.risk||
    !['ITEM','ITEM_DETAIL'].includes(prev.label)||prev.x1>=row.x0)return null;
 const label=BillocateEvidence.span(bundle,row.start,row.start+row.text.trimEnd().replace(/\s+\$?\d+[.,]\d\d$/,'').length);
 if(!label||prev.x1+2*(prev.y1-prev.y0)<label.x0||Math.min(prev.y1,label.y1)<=Math.max(prev.y0,label.y0))return null;
 return Number(prev.text.trim());
}
function retrySummary21(p,bundle,path,sum){
 const proof=path?.[0]?.retrySummary21;
 if(!proof)return spatialSummary(p,bundle,path,sum);
 if(!proof||proof.kind!=='calibrated-column'||bundle?.photos?.length!==1||path.length<3||
  !path.every((e,i)=>e.retry17===true&&e.proof16===true&&(!i||!e.retrySummary21))||
  p.fees.length||p.tip!==0||p.paymentTotal!==undefined||p.formatChoices||
  ![proof.sub,proof.tax,proof.total].every(n=>Number.isSafeInteger(n)&&n>=0)||proof.sub<=0||
  proof.sub!==sum||proof.sub+proof.tax!==proof.total||!Number.isSafeInteger(proof.total)||
  ['sub','tax','total'].every(k=>p[k]===proof[k]))return null;
 return {sub:proof.sub,tax:proof.tax,total:proof.total};
}
function productProposal20(p,bundle,structural){
 if(!structural||!p||!bundle||bundle.photos?.length!==1||p.proposal20||p.formatChoices||p.paymentTotal!==undefined||
   !Array.isArray(p.items)||!p.items.length||p.items.length>60||!p.sourceTrace||
   !Array.isArray(p.fees)||p.fees.some(f=>f.type!=='fixed'||!Number.isSafeInteger(f.value))||
   ![p.tax,p.tip].every(x=>Number.isSafeInteger(x)&&x>=0))return null;
 const path=bundle.path14,roles=bundle.role8;
 if(!Array.isArray(path)||path.length<2||path.length>40||!Array.isArray(roles))return null;
 if(p.items.some(x=>!Number.isSafeInteger(x.price)||x.price<0||!Number.isInteger(x.qty)||x.qty<1||x.qty>30||typeof x.name!=='string'||!x.name.trim()||x.name.length>100))return null;
 const sum=path.reduce((s,x)=>s+x.price,0);
 if(!Number.isSafeInteger(sum)||sum<=0)return null;
 const hasSub=p.sourceTrace.sub?.direct===true&&p.sourceTrace.sub.value===p.sub&&Number.isSafeInteger(p.sub)&&p.sub>0;
 const bySub=hasSub&&p.sub===sum;
 const byTotal=p.sub===null&&p.sourceTrace.total?.direct===true&&p.sourceTrace.total.value===p.total&&Number.isSafeInteger(p.total)&&p.total>0&&
  path.every(e=>e.proof16===true)&&sum+p.tax+p.tip+p.fees.reduce((s,f)=>s+f.value,0)===p.total;
 const summary21=retrySummary21(p,bundle,path,sum);
 if(!bySub&&!byTotal&&!summary21)return null;
 const delta=pathDiff19(p,bundle)||(summary21?{kind:"summary"}:null);
 if(!delta)return null;
 const clean=t=>String(t||'').trim().normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\d]/gu,'');
 const prefix=t=>/^([1-9]|[12]\d|30)\s*(?:[x×]\s+|\s+)(?=[\p{L}#])/iu.exec(t);
 const list=[],old=p.items.filter(x=>x.price>0);
 for(let i=0;i<path.length;i++){
  const e=path[i];
  if(!Number.isSafeInteger(e.price)||e.price<=0||typeof e.text!=='string'||e.text.length>100||!e.text.trim()||
     !Number.isInteger(e.start)||!Number.isInteger(e.end)||e.start<0||e.end<=e.start||e.end>roles.length||e.start<(path[i-1]?.end||0)||
     (e.retry17&&!summary21)||(!e.proof16&&!e.proofName17&&!(Number.isFinite(e.margin)&&e.margin>=2.5)))return null;
  const slice=roles.slice(e.start,e.end);
  if(slice.some(r=>typeof r?.text!=='string')||!slice.length)return null;
  const raw=slice.map(r=>r.text.trim()).join(' '),m=prefix(e.text.trim()),name=m?e.text.trim().slice(m[0].length).trim():e.text.trim();
  if(!/\p{L}{2}/u.test(name)||!name||name.length>100)return null;
  // Match printed role text, allowing established L17/L18 name reconstructions.
  const rawKey=clean(raw),nameKey=clean(name);
  if(!nameKey||(!rawKey.includes(nameKey)&&!e.proofName17))return null;
  // Do not offer a renamed item by absorbing an adjacent standalone section
  // header or modifier when the existing list already contains that item.
  const fragment=t=>t.trim().replace(/^\d{1,2}\s+/,'');
  const category=/^(?:sides|drinks|beverages|appetizers|starters|entrees|mains|desserts|specials|breakfast|lunch|dinner|salads|sandwiches)$/i;
  const modifier=/^(?:plain|regular|small|medium|large|hot|cold|mild|spicy|unsweetened|sweetened|to go|dine in|normal)$/i;
  const parts=slice.map(r=>fragment(r.text));
  if(!e.proofName17&&parts.length>1&&p.items.some(x=>x.price===e.price&&parts.some(t=>clean(t)===clean(x.name))&&clean(x.name)!==nameKey)&&parts.some(t=>clean(t)!==nameKey&&nameKey.includes(clean(t))&&(category.test(t)||modifier.test(t)||/^(?:no|without|with|extra|add|side|hold|less|sin|con)\b/i.test(t))))return null;
  const matches=p.items.map((x,k)=>({x,k})).filter(({x})=>clean(x.name)===nameKey&&x.price===e.price);
  const zeroMatch=p.items.map((x,k)=>({x,k})).filter(({x})=>clean(x.name)===nameKey&&x.price===0);
  let qty=null,qtySource='manual';
  if(m){qty=Number(m[1]);qtySource='printed-prefix';}
  else if(matches.length===1){qty=matches[0].x.qty;qtySource='imported';}
  else if(zeroMatch.length===1){qty=zeroMatch[0].x.qty;qtySource='imported-zero';}
  else{
   // A matching price at the same sequence position and a strict name fragment
   // can carry over the old quantity as a suggestion, not as proof.
   const a=old.length===path.length?old[i]:null,ak=clean(a?.name);
   if(a&&a.price===e.price&&ak.length>=3&&nameKey.includes(ak)){qty=a.qty;qtySource='imported-fragment';}
  }
  const explicit=printedQuantity20(bundle.text,name,e.price,e.derivedNet16===true);if(explicit!==null){qty=explicit;qtySource='printed-unit-detail';}
  if(qty===null){
   const same=p.items.filter(x=>x.qty===1&&clean(x.name)===nameKey);
   const exact=roles.slice(e.start,e.end).some(x=>x.role==='product'&&clean(x.text)===nameKey);
   if(summary21&&same.length===1&&exact&&p.items.filter(x=>clean(x.name)===nameKey).length===1&&
      !p.notes.some(n=>/^(?:Cantidad|Precio unitario)/.test(n)&&clean(n).includes(nameKey))){
    qty=same[0].qty;qtySource='same-product';
   }
   const fromColumn=columnQuantity(bundle,name);
   if(fromColumn!==null&&e.price%fromColumn!==0){qty=null;qtySource='manual';}
   if(fromColumn!==null&&e.price%fromColumn===0){qty=fromColumn;qtySource='quantity-column';}
  }
  list.push({name,price:e.price,qty,qtySource,raw});
 }
 const before=old.map(x=>[clean(x.name),x.price]);
 if(!summary21&&JSON.stringify(before)===JSON.stringify(list.map(x=>[clean(x.name),x.price])))return null;
 // Keep every zero-price item, except a uniquely matched zero row promoted to
 // a priced item by the new route. The preview explicitly lists kept/promoted.
 const zero=[],promoted=[];
 for(const x of p.items.filter(x=>x.price===0)){
  const k=clean(x.name);
  if(k&&list.filter(e=>clean(e.name)===k).length===1&&p.items.filter(e=>clean(e.name)===k).length===1)promoted.push({...x});
  else zero.push({...x});
 }
 return {p,bundle,list,zero,promoted,sum,basis:summary21?(path[0].retrySummary21?'retry-summary':'spatial-summary'):bySub?'subtotal':'total',...(summary21?{summary21}:{}),delta,original:JSON.stringify(p),originalTrace:JSON.stringify(p.sourceTrace)};
}
function buildProductResult20(offer,names,quantities){
 if(!offer||!Array.isArray(names)||!Array.isArray(quantities)||names.length!==offer.list.length||quantities.length!==offer.list.length||
   JSON.stringify(offer.p)!==offer.original||JSON.stringify(offer.p.sourceTrace)!==offer.originalTrace)return null;
 const list=[];
 for(const [i,e] of offer.list.entries()){
  const name=typeof names[i]==='string'?names[i].trim():'',q=String(quantities[i]??'').trim();
  if(!name||name.length>100||!/[\p{L}\d]/u.test(name)||/[\r\n]/.test(name)||!/^([1-9]|[12]\d|30)$/.test(q)||!Number.isSafeInteger(e.price)||e.price<=0)return null;
  list.push({name,price:e.price,qty:Number(q)});
 }
 const items=[...list,...offer.zero.map(x=>({...x}))];
 if(items.reduce((s,e)=>s+e.qty,0)>500||items.reduce((s,e)=>s+e.price,0)!==offer.sum)return null;
 const p=offer.p,result={...p,items,fees:p.fees.map(f=>({...f})),notes:[...p.notes],ignored:[...p.ignored],reviewRequired:true,structureReview:true,proposal20:true};
 // The alternate route is not the parser's direct provenance. Never forge a
 // source trace. Leave all product fields for independent confirmation.
 const traces=items.map(e=>({price:{value:e.price,direct:false,records:[]},quantity:{value:e.qty,direct:false,rows:[],tokens:[]}}));
 const trace={...p.sourceTrace,items:traces};
 if(offer.summary21){
  const current=retrySummary21(p,offer.bundle,offer.bundle.path14,offer.sum);
  if(!current||JSON.stringify(current)!==JSON.stringify(offer.summary21))return null;
  for(const k of ['sub','tax','total']){result[k]=current[k];trace[k]={value:current[k],direct:false,records:[],proposedSummary:true};}
 }
 Object.defineProperty(result,'sourceTrace',{value:trace});
 return result;
}
function validProductOffer20(offer,s,current,snapshot,blocked,assigned){
 return !!(offer&&s?.productOffer20===offer&&s.bundle===current&&offer.bundle===current&&offer.snapshot===snapshot&&!blocked&&!assigned&&
    [...s.fields.values()].every(f=>!f.editing&&f.status!=='confirmed'));
}

 function makeState(p,bundle,restored=false){
  const s={bundle,fields:new Map(),groups:new Map(),itemGroups:new Map(),feeKeys:new WeakMap(),feeTrace:new Map(),refTrace:new Map(),next:0,structure:null,restored,force:!!p?.reviewRequired,quantityWarning:false,structuralRisk:!!p?.structureReview};
  let offset=0;
  if(p){
   // Match parser warning payloads only to exact source rows. If any warning cannot
   // be localized unambiguously, retain the conservative whole-bill review.
   const warnings=p.notes.filter(n=>/^(?:Cantidad dudosa OCR|Cantidad ambigua|Precio unitario dudoso)(?:\s*:|$)/.test(n));
   const lines=bundle?.photos?.length===1?bundle.text.split('\n').map(x=>x.trim().replace(/\s+/g,' ')):[];
   const discount=p.fees.reduce((n,f)=>n+(f.type==='fixed'?Math.min(0,f.value):0),0);
   s.alignedSummary=p.sourceTrace?.sub?.source==='aligned';
   s.netSubtotal=discount<0&&p.sub>0&&p.items.reduce((n,x)=>n+x.price,0)+discount===p.sub;
   s.noSubtotal=p.sub===null&&lines.length>0&&!lines.some(l=>/sub[ -]?total/i.test(l))&&
    !p.fees.length&&!p.reviewInferred&&p.sourceTrace?.total?.direct&&p.sourceTrace?.tax?.direct&&balances(p,false);
   s.changedNames=p.items.filter(x=>x.nameAdjusted).map(x=>x.name);
   const alerts=lineAlerts(p,bundle),affected=new Set(),soft=new Set(),raw=$('raw').value;
   const canonical=x=>x.trim().replace(/\s+/g,' ');
   for(const warning of warnings){
    const payload=canonical(warning.slice(warning.indexOf(':')+1)),matches=[];
    p.items.forEach((row,i)=>{
     const rows=p.sourceTrace?.items[i]?.quantity?.rows||[];
     if(rows.length&&payload===canonical(rows.map(x=>raw.slice(x.start,x.end)).join(' ')))matches.push(i);
    });
    if(matches.length===1){affected.add(matches[0]);if(/^Cantidad dudosa OCR:/.test(warning))soft.add(matches[0]);}else s.quantityWarning=true;
   }
   p.items.forEach((row,i)=>{
    const key='g'+(++s.next),members=items.slice(offset,offset+row.qty);offset+=row.qty;
    s.groups.set(key,{possibleName:!!lines.length&&uncertainLabel(row,lines),doubt:localDoubt(bundle,p.sourceTrace?.items[i],row),blc:alerts.get(i),name:row.name,priceTrace:p.sourceTrace?.items[i]?.price,quantityTrace:p.sourceTrace?.items[i]?.quantity,quantityWarning:!!row.reviewInferred||!!row.groupedDetail||affected.has(i),softWarning:!row.reviewInferred&&!row.groupedDetail&&soft.has(i)&&!p.notes.some(n=>/^(?:Cantidad ambigua|Precio unitario dudoso)/.test(n)&&canonical(n.slice(n.indexOf(':')+1))===canonical((p.sourceTrace?.items[i]?.quantity?.rows||[]).map(x=>raw.slice(x.start,x.end)).join(' ')))});
    members.forEach(it=>s.itemGroups.set(it.id,key));
   });
   fees.forEach((fee,i)=>{const key='f'+(++s.next);s.feeKeys.set(fee,key);s.feeTrace.set(key,p.sourceTrace?.fees[i]);});
   for(const [id,k] of [['tax','tax'],['tip','tip'],['printedSub','sub'],['printedTotal','total']])s.refTrace.set(id,p.sourceTrace?.[k]);
  }
  // S-01: only rows with an ambiguous name-amount pairing need review, if every flagged row
  // with an amount is traced to an imported field. Otherwise the whole receipt is reviewed.
  // A flagged name without an amount cannot hide a wrong value: its amount is either on a
  // flagged traced row (pending) or missing, which the sum/total reconciliation reports.
  // A bill that does not add up is reported once, live (mismatchNotice), instead of flagging every
  // field: it can never be finalized while it does not reconcile. Reconciliation is what lets
  // readable quantities and unprinted zero charges pass without confirmation.
  s.reconciled=!!p&&reconciles();
  const conflict=p&&bundle&&competingReading(p,bundle);
  s.verified=!!(p&&!p.summaryInferred&&s.reconciled&&!conflict&&verified(p,bundle));
  s.tiltSettled=s.verified||!!(!p?.summaryInferred&&!conflict&&p&&bundle?.associationRisk&&s.reconciled&&altSettles(p,bundle));
  if(s.verified)s.force=s.structuralRisk=false;
  if(conflict||!s.verified&&[...s.groups.values()].some(g=>g.doubt?.wrapped))s.force=s.structuralRisk=true;
  if(p&&bundle?.associationRisk&&!s.tiltSettled&&!associationCovered(p,bundle))s.force=s.structuralRisk=true;
  // Beta 1.14: a structural doubt is ONE whole-receipt check, not every field marked pending.
  // Preserve every individual baseline check. Represent the new shared ambiguity once.
  s.check14=s.verified?conflict14(p,bundle):[];
  if(s.verified&&(s.check14.length||shiftedChain(p,bundle)||displacedOrphan(p,bundle)||roleConflict8(p,bundle)||detachedConflict9(p,bundle)||nameConflict11(p,bundle)||nameConflict12(p,bundle)||chainConflict13(p,bundle))){
   s.verified=false;s.force=s.structuralRisk=s.shifted6=true;
  }
  if(conflict16(p,bundle)||conflict17(p,bundle)){
   s.verified=false;s.force=s.structuralRisk=true;
   s.direct16=true;
  }
  if(s.force)s.structuralRisk=true;
  const delta19=pathDiff19(p,bundle);
  if(!s.structuralRisk&&missingFragment19(p,bundle,delta19)){s.verified=false;s.force=s.structuralRisk=true;s.direct16=true;}
  if(s.structuralRisk)s.pathDiff19=delta19;
  if([...s.groups.values()].some(g=>g.possibleName)||s.netSubtotal)s.verified=false;
  if(p&&Array.isArray(bundle?.path14)&&bundle.path14.length&&!s.structuralRisk&&!s.reconciled&&
     spatialSummary(p,bundle,bundle.path14,bundle.path14.reduce((n,e)=>n+e.price,0))){
   s.structuralRisk=s.force=true;s.verified=false;
  }
  if(p?.proposal20||p?.reviewInferred){s.verified=false;s.force=s.structuralRisk=true;}
  return s;
 }
 function altSettles(p,bundle){
  if(typeof bundle.altText!=='string'||!bundle.altText.trim()||p.total===null)return false;
  let a;try{a=baseParse(bundle.altText);}catch{return false;}
  if(!a||a.total!==p.total||a.formatChoices||a.fees.some(f=>f.type!=='fixed'||!Number.isInteger(f.value)))return false;
  const net=a.items.reduce((n,it)=>n+it.price,0),charges=a.fees.reduce((n,f)=>n+f.value,0),off=a.fees.filter(f=>f.value<0).reduce((n,f)=>n+f.value,0);
  if(![net,charges,a.tax,a.tip].every(Number.isInteger))return false;
  const addsUp=net+charges+a.tax+a.tip===a.total&&(a.sub===null||a.sub===net||a.sub===net+off);
  return !addsUp;
 }
 function reconciles(){
  try{const c=compute(),sub=$('printedSub').value.trim(),total=$('printedTotal').value.trim();return !!total&&c.total===cents(total)&&(!sub||c.sub===cents(sub)||matchesNetDiscountSubtotal(c,cents(sub),total));}catch{return false;}
 }
 function traceRanges(trace){
  const out=[];if(!trace)return out;
  for(const r of trace.rows||[])out.push(r);
  for(const t of trace.tokens||[])out.push(t);
  for(const rec of trace.records||[]){for(const r of rec.rows||[])out.push(r);if(rec.token)out.push(rec.token);}
  return out.filter(r=>r&&Number.isInteger(r.start)&&Number.isInteger(r.end));
 }
 function riskIn(bundle,ranges){return !!bundle&&ranges.some(r=>bundle.map.slice(r.start,r.end).some(b=>b?.risk===true));}
 function associationCovered(p,bundle){
  const t=p.sourceTrace;if(!t||bundle.text!==$('raw').value)return false;
  const ranges=[...t.items.flatMap(x=>[...traceRanges(x.price),...traceRanges(x.quantity)]),...t.fees.flatMap(traceRanges),...['tax','tip','sub','total'].flatMap(k=>traceRanges(t[k]))];
  let start=0;
  for(const line of bundle.text.split('\n')){
   const end=start+line.length;
   if(/\d[.,]\d{2}/.test(line)&&bundle.map.slice(start,end).some(b=>b?.risk===true)&&!ranges.some(r=>r.start<end&&r.end>start))return false;
   start=end+1;
  }
  return true;
 }
 function amount(fn){try{return fn();}catch{return null;}}
 function signature(v){return JSON.stringify(v);}
 function evidence(trace){
  if(!state?.bundle||!trace?.direct)return [];
  const ranges=trace.tokens||trace.records?.map(r=>r.token)||[];
  if(!ranges.length||ranges.some(r=>!r))return [];
  const spans=ranges.map(r=>BillocateEvidence.span(state.bundle,r.start,r.end));
  return spans.every(Boolean)?spans:[];
 }
 function rowEvidence(trace){
  const rows=trace?.rows?.length?trace.rows:(trace?.records||[]).flatMap(r=>r.rows||[]);
  if(!state?.bundle||!rows.length)return [];
  return rows.map(r=>BillocateEvidence.span(state.bundle,r.start,r.end)).filter(Boolean).map(span=>({...span,wholeRow:true}));
 }
 // General policy (Juan, Beta 1.8): when the bill reconciles to the cent with the printed
 // subtotal and total, a quantity needs no confirmation unless the parser warned about it
 // or the line amount is not divisible by it.
 // A quantity misread on a reconciled bill cannot change any amount: the line amount is
 // printed and checked by the totals; units only decide how the line can be shared.
 function readableQuantity(g,qty,price){
  if(!state||state.restored||state.quantityWarning||g?.quantityWarning||!state.bundle)return false;
  if(price===null||price%qty!==0)return false;
  const q=g?.quantityTrace,p=g?.priceTrace;
  if(!p?.direct)return false;
  const ps=evidence(p);if(!ps.length||ps.some(x=>x.risk&&!state.tiltSettled||x.minConf<THRESHOLD))return false;
  // The quantity digit's own confidence does not matter here: on a reconciled bill it cannot
  // move money (Juan: alert only what cannot be read and what does not add up).
  if(qty!==1&&!q?.direct)return false;
  return !conflictingQuantity(g,qty,price);
 }
 function digitReadable(g){
  const q=g?.quantityTrace;if(!q?.direct)return false;
  const qs=evidence(q);return qs.length>0&&qs.every(x=>(!x.risk||state.tiltSettled)&&x.minConf>=THRESHOLD);
 }
 // A printed number that implies another unit count (a unit price such as "2 @ 3.50" or
 // "3.50 c/u", or a separate count column such as "Adult Dinner   2") keeps the quantity
 // pending: that is a readable contradiction, not noise.
 function conflictingQuantity(g,qty,price){
  const raw=state.bundle.text,rows=[...(g.quantityTrace?.rows||[]),...(g.priceTrace?.records||[]).flatMap(r=>r.rows||[])];
  if(!rows.length)return false;
  const skip=[...(g.quantityTrace?.tokens||[]),...(g.priceTrace?.records||[]).map(r=>r.token).filter(Boolean)];
  const first=Math.min(...rows.map(r=>r.start)),last=Math.max(...rows.map(r=>r.end));
  const lineAt=pos=>{const a=raw.lastIndexOf('\n',pos-1)+1,b=raw.indexOf('\n',pos);return [a,b<0?raw.length:b];};
  const spans=[[first,last]];
  // A following line that is itself another imported item ("2 x Espresso $10.00") is not a unit price.
  const otherRows=[...state.groups.values()].filter(x=>x!==g&&/\p{L}{2,}/u.test(x.name||'')).flatMap(x=>(x.priceTrace?.records||[]).flatMap(r=>r.rows||[]));
  // On a reconciled, independently classified receipt, a following directly
  // traced summary/charge row is not evidence of a different unit count.
  // Untraced rows and genuine unit-price details remain eligible.
  const financialRows=state.verified&&state.reconciled&&g.priceTrace?.direct&&g.priceTrace.value===price?
   [...state.refTrace.values(),...state.feeTrace.values()].filter(t=>t?.direct).flatMap(t=>
    (t.records||[]).flatMap(r=>(r.rows||[]).filter(row=>r.token&&r.token.start>=row.start&&r.token.end<=row.end))):[];
  const nb=raw.indexOf('\n',last);
  if(nb>=0){
   const nl=lineAt(nb+1);
   const financial=financialRows.some(r=>r.start===nl[0]&&r.end===nl[1]);
   if(!financial&&!otherRows.some(r=>r.start<nl[1]&&r.end>nl[0]))spans.push(nl);
  }
  if(first>0){const pr=lineAt(first-1);if(/^\s*\d{1,2}\s*$/.test(raw.slice(pr[0],pr[1])))spans.push(pr);}
  const implies=n=>Number.isInteger(n)&&n>=2&&n<=30&&n!==qty;
  for(const [a,b] of spans){
   let t=raw.slice(a,b);
   for(const k of skip)if(k.start>=a&&k.end<=b)t=t.slice(0,k.start-a)+' '.repeat(k.end-k.start)+t.slice(k.end-a);
   for(const m of t.matchAll(/(?<![\d.,#])\$?(\d{1,4})[.,](\d{2})(?![\d])/g)){const u=Number(m[1])*100+Number(m[2]);if(u>0&&u!==price&&price%u===0&&implies(price/u))return true;}
   const ints=t.replace(/\$?\d+[.,]\d{2}/g,' ');
   for(const m of ints.matchAll(/(?<![\w#.,\/-])(\d{1,2})(?![\w.,\/%-])/g)){const n=Number(m[1]);if(implies(n)&&price%n===0)return true;}
  }
  return false;
 }
 // A product name wrapped onto the following lines (e.g. Square) belongs in the excerpt box.
 function wrappedName(d){
  const raw=state?.bundle?.text,name=d.itemName,rows=traceRanges(d.trace).filter(r=>r.end>r.start);
  if(!raw||!name||!rows.length)return [];
  let pos=raw.indexOf('\n',Math.max(...rows.map(r=>r.end)));const out=[];
  while(pos>=0&&out.length<2){
   const start=pos+1,end=raw.indexOf('\n',start)<0?raw.length:raw.indexOf('\n',start),line=raw.slice(start,end).trim();
   if(!line||!name.includes(line)||/\d[.,]\d{2}/.test(line))break;
   const sp=BillocateEvidence.span(state.bundle,start,end);if(!sp)break;
   out.push({...sp,wholeRow:true});pos=end<raw.length?end:-1;
  }
  return out;
 }
 function itemMembers(key){return items.filter(it=>state.itemGroups.get(it.id)===key);}
 function groupPrice(key,value){
  const members=itemMembers(key),weights=members.map(it=>it.qty);
  const values=allocate(cents(value),weights);
  members.forEach((it,i)=>it.price=dec(values[i]));drawItems();
 }
 function groupQuantity(key,value){
  if(!/^\d+$/.test(String(value).trim())||Number(value)<1||Number(value)>30)throw Error(tr('Introduce entre 1 y 30 unidades.','Enter 1 to 30 units.'));
  const qty=Number(value),members=itemMembers(key),before=members.reduce((n,it)=>n+it.qty,0);
  if(qty===before)return;
  const total=members.reduce((n,it)=>n+cents(it.price),0);
  if(members.some(it=>it.assigned.length)&&!confirm(tr('Cambiar las unidades quitará las asignaciones de este producto. ¿Continuar?','Changing units clears this item’s assignments. Continue?')))throw Error(tr('Cambio cancelado.','Change cancelled.'));
  const names=[...new Set(members.map(it=>it.name.replace(/\s+\(\d+\/\d+\)$/,'')))];
  if(names.length!==1)throw Error(tr('Los nombres de estas unidades difieren. Corrige las unidades en Productos.','These unit names differ. Edit the units in Items.'));
  const pos=items.indexOf(members[0]),name=names[0];state.groups.get(key).name=name;
  const replacement=allocate(total,Array(qty).fill(1)).map((v,i)=>({id:nextId++,name:qty===1?name:name+' ('+(i+1)+'/'+qty+')',price:dec(v),qty:1,assigned:[]}));
  const ids=new Set(members.map(it=>it.id));items=items.filter(it=>!ids.has(it.id));items.splice(pos,0,...replacement);
  replacement.forEach(it=>state.itemGroups.set(it.id,key));drawItems();
 }
 function descriptors(){
  const s=state,list=[],members=new Map();
  for(const it of items){
   let key=s.itemGroups.get(it.id);
   if(!key){key='g'+(++s.next);s.itemGroups.set(it.id,key);s.groups.set(key,{name:it.name});}
   if(!members.has(key))members.set(key,[]);members.get(key).push(it);
  }
  for(const [key,group] of members){
   const g=s.groups.get(key),label=[...new Set(group.map(it=>it.name.replace(/\s+\(\d+\/\d+\)$/,'')))].join(' / '),identity=group.map(it=>[it.id,it.name,it.qty]);
   const qty=group.reduce((n,it)=>n+it.qty,0),price=amount(()=>group.reduce((n,it)=>n+cents(it.price),0));
   list.push({key:key+'-price',itemName:label,label:label+' · '+tr('Importe de la línea','Line amount'),value:price,kind:'money',wrapped:g.doubt?.wrapped,blc:g.blc,possibleName:g.possibleName,mandatory:g.possibleName||g.blc||g.doubt?.wrapped,trace:g.priceTrace,sig:signature([identity,group.map(it=>it.price)]),set:v=>groupPrice(key,v)});
   // A "2 Name" prefix without "x" is flagged by the parser because it could belong to the name.
   // On a reconciled bill with the digit read clearly, it is accepted like any other quantity.
   const softOk=g.softWarning&&!s.alignedSummary&&s.reconciled&&readableQuantity({...g,quantityWarning:false},qty,price)&&digitReadable(g);
   const plain=softOk||readableQuantity(g,qty,price);
   list.push({key:key+'-qty',itemName:label,label:label+' · '+tr('Cantidad','Quantity'),value:qty,kind:'quantity',trace:g.quantityTrace,plain,mandatory:g.doubt?.units||g.doubt?.wrapped||s.quantityWarning||g.quantityWarning&&!softOk||(qty>1&&price!==null&&price%qty!==0),sig:signature(identity),set:v=>groupQuantity(key,v)});
  }
  const sub=amount(()=>chargeSubtotal());
  for(const [id,label] of [['tax',tr('Impuestos','Tax')],['tip',tr('Propina','Tip')]]){
   const value=amount(()=>{if(chargeMode(id)==='percent'&&sub===null)throw Error('subtotal');return readCharge(id,sub??0);});
   list.push({key:id,label,value,kind:'money',trace:s.refTrace.get(id),unprintedZero:value===0&&!s.refTrace.get(id)?.proposedSummary&&!traceRanges(s.refTrace.get(id)).length,sig:signature(value),set:v=>{const n=cents(v);setChargeMode(id,'fixed');$(id).value=dec(n);setMessage(id+'Notice','');}});
  }
  const enabled=$('hasFees').value==='yes',activeFees=enabled?fees:[];
  for(const fee of activeFees){
   let key=s.feeKeys.get(fee);if(!key){key='f'+(++s.next);s.feeKeys.set(fee,key);}
   const value=amount(()=>{if(fee.type==='percent'&&sub===null)throw Error('subtotal');return fee.type==='percent'?percent(sub,cents(fee.value,true)):cents(fee.value,true);});
   list.push({key,label:fee.name||tr('Cargo o descuento','Charge or discount'),value,kind:'signed',trace:s.feeTrace.get(key),sig:signature([fee.name,value]),set:v=>{const n=cents(v,true);fee.value=dec(n);fee.type='fixed';fee.globalConfirmed=false;normalizeFeeDecision(fee,true);drawFees();}});
  }
  for(const [id,label] of [['printedSub',tr('Subtotal impreso','Printed subtotal')],['printedTotal',tr('Total pagado','Paid total')]]){
   const raw=$(id).value.trim(),value=raw?amount(()=>cents(raw)):null;
   list.push({key:id,label,value,kind:'money',mandatory:id==='printedTotal'||s.netSubtotal&&!s.structuralRisk,netSubtotal:id==='printedSub'&&s.netSubtotal,trace:s.refTrace.get(id),sig:signature(raw),optional:id==='printedSub'&&!raw,set:v=>{const n=cents(v);$(id).value=dec(n);$('missingTotalsAck').checked=false;$('amountAmbiguityAck').checked=false;}});
  }
  const structural=signature([Array.from(members.keys()),enabled,activeFees.map(f=>s.feeKeys.get(f))]);
  if(s.structure===null)s.structure=structural;
  if(s.structuralRisk)list.push({key:'receipt-layout',shifted6:s.shifted6,label:s.shifted6?tr('Comprueba qué precio corresponde a cada producto','Check which price belongs to each item'):tr('Revisa todos los productos y cargos','Review all items and charges'),value:0,kind:'structure',wholeReceipt:true,sig:signature([structural,items.map(it=>[it.id,it.name,it.price,it.qty]),activeFees.map(f=>[f.name,f.value,f.type]),...['tax','tip','printedSub','printedTotal'].map(id=>$(id).value),chargeMode('tax'),chargeMode('tip')])});
  if(structural!==s.structure||s.fields.has('structure'))list.push({key:'structure',label:tr('Productos o cargos añadidos/eliminados','Items or charges added/removed'),value:0,kind:'structure',sig:structural});
  return list;
 }
 function refresh(){
  if(!state)return [];
  const desc=descriptors(),next=new Map();
  for(const d of desc){
   let field=state.fields.get(d.key);
   if(!field){
    const spans=evidence(d.trace);
    const direct=spans.length>0&&d.trace.value===d.value;
    const risk=!state.tiltSettled&&riskIn(state.bundle,traceRanges(d.trace));
    const absent=d.optional&&state.noSubtotal&&state.reconciled&&!state.structuralRisk;
    field={sig:d.sig,spans:direct&&!risk?spans:d.kind==='quantity'||risk?rowEvidence(d.trace):[],risk,status:!state.restored&&!d.mandatory&&!risk&&(direct&&spans.every(x=>x.minConf>=THRESHOLD)||d.plain===true||d.unprintedZero===true&&!!state.bundle||absent)&&(d.value!==null||absent)?'clear':'pending',editing:false,draft:'',error:''};
   }else if(field.sig!==d.sig){
    field={sig:d.sig,spans:[],status:'pending',editing:false,draft:'',error:''};
   }
   // A price edit can introduce a non-divisible quantity even when its own value is unchanged.
   if(d.mandatory&&!field.mandatory&&field.status!=='pending'){field.status='pending';field.editing=false;}
   field.mandatory=!!d.mandatory;
   if(d.value===null&&!d.optional)field.status='pending';
   next.set(d.key,field);
  }
  state.fields=next;
  return desc;
 }
 // Both checks remain independently tracked and invalidated on edits.
 function finalPair(){
  const total=state?.fields.get('printedTotal'),layout=state?.fields.get('receipt-layout');
  return !!(total?.status==='pending'&&layout?.status==='pending'&&!total.editing&&!layout.editing&&
   !state.restored&&state.bundle&&!state.offer&&!state.productOffer20&&items.length&&pendingCount()===2&&reconciles());
 }
 function pendingCount(){return [...(state?.fields.values()||[])].filter(f=>f.status==='pending').length;}
 function summaryPair(desc){
  if(!state?.bundle||state.restored)return false;
  return ['printedSub','tax'].every(key=>{
   const d=desc.find(x=>x.key===key),f=state.fields.get(key);
   return d?.value>0&&!d.netSubtotal&&f?.status==='pending'&&!f.editing;
  });
 }
 function focusReview(key,editing=false){
  const box=$('smart-'+key),host=$('smartReview');
  const target=editing?box?.querySelector?.('input'):host.querySelector?.('[data-state="pending"] button:not(:disabled)');
  (target||document.getElementById('paymentConfirmation')?.querySelector?.('[data-state=pending] button:not(:disabled)')||host.querySelector?.('h3'))?.focus?.();
 }
 function confirmed(d,field){
  if(state?.fields.get(d.key)!==field||d.value===null&&!d.optional||d.wholeReceipt&&!items.length)return;
  field.status='confirmed';field.editing=false;field.error='';invalidate();focusReview(d.key);
 }
 function correction(d,field){
  if(state?.fields.get(d.key)!==field)return;
  try{
   d.set(field.draft);
   // A correction can change other fields too. Only the explicitly edited field is confirmed.
   const fresh=refresh().find(x=>x.key===d.key);
   if(!fresh||fresh.value===null&&!fresh.optional)throw Error(tr('Importe no válido.','Invalid amount.'));
   const current=state.fields.get(d.key);current.status='confirmed';current.editing=false;current.error='';
   invalidate();focusReview(d.key);
  }catch(e){field.error=e.message||String(e);render();focusReview(d.key,true);}
 }
 // One full decode per photo and click, released right after the excerpts are drawn.
 async function cropPreview(spans,host,bundle){
  for(const photoIndex of [...new Set(spans.map(x=>x.photoIndex))]){
   let im=null;
   try{
    const photo=bundle.photos.find(p=>p.photoIndex===photoIndex);
    if(!photo?.file)continue;
    im=await decodePhoto(photo.file);
    if(!host.isConnected||state?.bundle!==bundle)return;
    if(im.naturalWidth!==photo.width||im.naturalHeight!==photo.height)continue;
    // Rows of one field that sit close together (a wrapped name, a joined price line) are
    // highlighted as one box, so the name and the amount appear together.
    const merged=[];
    for(const sp of spans.filter(x=>x.photoIndex===photoIndex).sort((a,b)=>a.y0-b.y0)){
     const prev=merged[merged.length-1],lh=Math.max(8,sp.y1-sp.y0);
     if(prev&&sp.y0-prev.y1<lh*1.5)Object.assign(prev,{x0:Math.min(prev.x0,sp.x0),x1:Math.max(prev.x1,sp.x1),y0:Math.min(prev.y0,sp.y0),y1:Math.max(prev.y1,sp.y1),wholeRow:prev.wholeRow||sp.wholeRow,text:prev.text+'\n'+sp.text,lh:Math.max(prev.lh,lh)});
     else merged.push({...sp,lh});
    }
    for(const span of merged){
     // CTC token edges are approximate. Expand the highlight by a character-scale step and
     // a little vertical margin, and show neighbouring rows across the photo width as context.
     const lh=span.lh,step=span.wholeRow?lh*.3:Math.max(1,(span.x1-span.x0)/Math.max(1,Array.from(span.text||'').length)*.45);
     const bx0=Math.max(0,span.x0-step),bx1=Math.min(photo.width,span.x1+step),by0=Math.max(0,span.y0-lh*.25),by1=Math.min(photo.height,span.y1+lh*.25);
     const ctxRows=lh*4.5,x=0,y=Math.max(0,by0-ctxRows),w=photo.width,h=Math.min(photo.height,by1+ctxRows)-y;
     if(w<=0||h<=0)continue;
     const c=document.createElement('canvas'),scale=Math.min(3,640/w,420/h);c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
     const ctx=c.getContext('2d');if(!ctx)continue;
     ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(im,x,y,w,h,0,0,c.width,c.height);
     ctx.strokeStyle='#d97706';ctx.lineWidth=3;ctx.strokeRect((bx0-x)*scale,(by0-y)*scale,(bx1-bx0)*scale,(by1-by0)*scale);
     c.setAttribute('role','img');c.setAttribute('aria-label',tr('Fragmento de la fotografía original','Original photo excerpt'));host.append(c);
    }
   }catch{} // An unavailable preview never marks a field verified.
   finally{releasePhoto(im);}
  }
 }
 // Multi-photo merge: shown here only when lines were removed as repeated, or when the
 // photos did not overlap and the bill does not reconcile. Reconciliation stays the gate.
 function mergeNotice(host){
  const n=typeof window!=='undefined'?window.billocateMergeNotice:null;
  if(!n||n.text!==$('raw').value||!(n.removed.length||n.warnings.length))return;
  let mismatch=true;try{const c=compute(),t=$('printedTotal').value.trim();mismatch=!t||c.total!==cents(t);}catch{}
  if(!n.removed.length&&!mismatch)return;
  const box=el('div',{class:'smart-field',id:'smart-merge','data-state':'notice'});
  box.append(el('strong',{},tr('Unión de las fotos','Photo merge')));
  box.append(el('small',{},tr('Comprueba que no falten ni se repitan productos entre una foto y otra.','Check that no items are missing or repeated between photos.')));
  n.warnings.forEach(w=>box.append(localMessageNode('p',{class:'warn'},w)));
  n.removed.forEach(r=>{const d=el('details');d.append(localMessageNode('summary',{},'Foto '+r.page+': '+r.lines.length+' línea(s) coincidentes omitidas'));r.lines.forEach(l=>d.append(el('div',{},l)));box.append(d);});
  if(n.removed.length)box.append(btn(tr('Restaurar las líneas omitidas','Restore omitted lines'),()=>{$('restoreRaw').click();window.billocateMergeNotice=null;importText();}));
  host.append(box);
 }
 // Live check: when the items, charges, subtotal and total do not add up, say so once (and by how much).
 function mismatchNotice(host){
  let c;try{c=compute();}catch{return false;}
  const sub=$('printedSub').value.trim(),total=$('printedTotal').value.trim();const out=[];
  try{if(sub&&c.sub!==cents(sub)&&!(total&&matchesNetDiscountSubtotal(c,cents(sub),total)))out.push(tr('Productos ','Items ')+money(c.sub)+tr(' frente al subtotal impreso ',' vs printed subtotal ')+money(cents(sub))+' ('+tr('diferencia ','difference ')+money(c.sub-cents(sub))+').');}catch{}
  try{if(total&&c.total!==cents(total))out.push(tr('Cuenta calculada ','Calculated bill ')+money(c.total)+tr(' frente al total pagado ',' vs paid total ')+money(cents(total))+' ('+tr('diferencia ','difference ')+money(c.total-cents(total))+').');}catch{}
  if(!out.length)return false;
  if(host){
   const box=el('div',{class:'smart-field',id:'smart-mismatch','data-state':'pending'});
   box.append(el('strong',{},tr('La factura no cuadra','The bill does not add up')));
   out.forEach(t=>box.append(el('p',{class:'warn'},t)));
   if(state?.scan6&&state.bundle?.map&&state.bundle===BillocateEvidence.get($('raw').value)&&state.scan6===JSON.stringify(baseDraft())&&
      ![...state.fields.values()].some(f=>f.editing||f.status==='confirmed')){
    let count=0;
    for(const [key,g] of state.groups){
     const rec=g.priceTrace?.records;
     if(!g.priceTrace?.direct||rec?.length!==1||!rec[0].token)continue;
     const t=rec[0].token,spans=state.bundle.map.slice(t.start,t.end);
     if(!spans.length||!spans.every(x=>x?.spatial6&&x.minConf>=THRESHOLD))continue;
     const hint=el('small',{'data-spatial':key},tr('Comprueba en la foto si el precio corresponde a «','Check the photo to see whether the price belongs to “')+g.name+tr('».','”.'));
     box.append(hint);if(++count===2)break;
    }
   }
   box.append(el('small',{},tr('Puede faltar o sobrar un producto o cargo, o haber un importe mal leído. Abre «Ver productos e importes leídos» y compáralos con la foto.','An item or charge may be missing or extra, or an amount misread. Open «View items and amounts read» and compare them with the photo.')));
   host.append(box);
  }
  return true;
 }
 // Parser log stays hidden; only lines with a nonzero amount that were not used come here, and only when money does not reconcile.
 function omittedNotice(host){
  const n=typeof window!=='undefined'?window.billocateParseLog:null;
  if(!n||n.text!==$('raw').value)return;
  const money=l=>/\d[.,]\d{2}\b/.test(l)&&!/c\s*\/\s*u|@|\b(?:each|ea|cada)\b/i.test(l)&&!/^[^\d]*(?:0+[.,]00\b[^\d]*)+$/.test(l);
  const pre=/^(?:Línea con importe sin clasificar|Importe no reconocido|Descuento individual pendiente):\s*/;
  const lines=[...new Set([...n.notes.filter(x=>pre.test(x)).map(x=>x.replace(pre,'')),...n.ignored].filter(money))];
  if(!lines.length)return;
  let mismatch=true;try{const c=compute(),t=$('printedTotal').value.trim();mismatch=!t||c.total!==cents(t);}catch{}
  if(!mismatch)return;
  const box=el('div',{class:'smart-field',id:'smart-omitted','data-state':'notice'});
  box.append(el('strong',{},tr('Líneas con importe no usadas','Unused lines with amounts')));
  box.append(el('small',{},tr('El total no cuadra todavía. Si alguna de estas líneas es un producto o cargo, añádela; si es un pago o cambio, ignórala.','The total does not match yet. If any of these lines is an item or charge, add it; if it is a payment or change, ignore it.')));
  lines.slice(0,12).forEach(l=>box.append(el('div',{},l)));
  host.append(box);
 }
// More specific guidance, scoped to the current scan and unresolved structure.
// Names/amounts are displayed as advisory text only, never applied to the bill.
function wrappedHint18(d,f,s,current){
 if(!d?.wholeReceipt||f?.status!=='pending'||!s?.bundle||s.bundle!==current)return '';
 const hits=s.bundle.path14?.filter(e=>e.wrappedGroup18===true&&e.proofName17===true&&typeof e.text==='string'&&e.text.length<=60&&Number.isSafeInteger(e.price)&&e.price>0)||[];
 if(hits.length!==1)return '';
 const e=hits[0],label=e.text.trim(),amount=(e.price/100).toFixed(2);
 if(!label)return '';
 return tr('Posible producto: «'+label+'» ('+amount+'). Un nombre puede estar reemplazado por sus modificadores. Comprueba ambas líneas en la foto y corrige solo si corresponde.','Possible item: “'+label+'” ('+amount+'). A product name may have been replaced by its modifiers. Check both lines in the photo and correct only if appropriate.');
}

 function reasonText(d,f,confirmKind){
  if(f.status==='pending'){
   if(d.blc==='FEE')return tr('¿Es un cargo? Se leyó como producto. Si es un cargo compartido, quítalo de productos y añádelo una sola vez en cargos.','Is this a fee? It was read as an item. For a shared fee, remove the item and add it once under charges.');
   if(d.possibleName)return tr('Comprueba el nombre junto a este precio. Puede faltar una palabra o haber un dígito en lugar de una letra.','Check the name next to this price for a missing word or a digit in place of a letter.');
   if(d.netSubtotal)return tr('El subtotal parece incluir el descuento. Confirma que se descontó una sola vez.','The subtotal appears to include the discount. Check that it was applied once.');
   if(d.trace?.source==='aligned')return tr('Comprueba el subtotal y el impuesto en la columna de importes de la foto.','Check the subtotal and tax against the amount column in the photo.');
   if(d.trace?.source==='unit')return tr('Precio unitario por cantidad, antes del impuesto. Comprueba ambas columnas.','Unit price times quantity before tax. Check both columns.');
   if(d.trace?.source==='state')return tr('Confirma el impuesto estatal y los subtotales por sección.','Check state tax and department subtotals.');
   if(d.trace?.source==='departments')return tr('Hay subtotales por sección. Comprueba si figura un subtotal general.','Check whether an overall subtotal is printed in addition to department subtotals.');
   if(d.trace?.source==='sign')return tr('Signo ambiguo. Comprueba si se sumó el cargo de servicio.','Ambiguous sign. Check whether the service fee was added.');
  }
  if(d.trace?.reviewInferred&&f.status==='pending'){
   if(d.kind==='quantity')return tr('Comprueba el nombre y las unidades con las líneas originales de la foto.','Check the name and quantity against the original lines in the photo.');
   if(d.key==='tip')return tr('Comprueba que la propina esté incluida en el total pagado.','Check that the paid total includes this tip.');
   if(d.key==='tax')return tr('Se sumaron varias líneas de impuesto. Verifica cada importe en la foto.','Multiple tax lines were added. Verify each amount in the photo.');
   return tr('Se detectó un cargo de servicio. Comprueba el importe y que no esté incluido dos veces.','Check the service charge amount and make sure it is counted only once.');
  }
  const wrapped18=wrappedHint18(d,f,state,BillocateEvidence.get($('raw').value));if(wrapped18)return wrapped18;
  const specific19=moreSpecific19(d,f,state,BillocateEvidence.get($('raw').value),!!d.wholeReceipt&&f.status==='pending'&&!!state?.scan6&&state.scan6===JSON.stringify(baseDraft()));if(specific19)return specific19;
  if(d.wholeReceipt&&f.status==='pending'&&state?.direct16)return tr('Una segunda lectura encontró posibles diferencias o detalles adicionales. Comprueba los nombres, precios y cargos en la foto antes de confirmar.','A second reading found possible differences or additional details. Check names, prices and charges against the photo before confirming.');

  if(d.shifted6&&f.status==='pending'&&state?.check14?.length&&state.scan6===JSON.stringify(baseDraft())&&state.bundle===BillocateEvidence.get($('raw').value)){
   const list=state.check14.slice(0,3).map(i=>'#'+(i+1)+' ('+(state.bundle.path14[i].price/100).toFixed(2)+')').join(', ');
   return tr('Revisa en la foto qué producto corresponde a cada importe. Empieza por '+list+'. El total cuadra aunque los nombres puedan estar desplazados.','Match each amount to its item in the photo. Start with '+list+'. The total can match even if names are shifted.');
  }
  if(d.shifted6&&f.status==='pending')return tr('El total cuadra. Comprueba en la foto que cada precio corresponda al producto indicado.','The total matches. Check the photo to make sure each price belongs to the listed item.');
  if(d.wrapped&&f.status==='pending')return tr('El nombre puede ocupar dos líneas. Comprueba a qué producto corresponden la cantidad y el importe.','The name may span two lines. Check which item the quantity and amount belong to.');
  if(d.blc&&f.status==='pending')return tr('BLC detectó que esta línea podría no ser un producto. Compárala con la foto. Si corresponde a un cargo o a un pago, corrige la lista de productos.','BLC flagged this line as a possible non-item. Compare it with the photo. If it is a charge or payment, edit the item list.');
  return confirmKind&&f.status==='pending'?tr('Confirma que coincide con lo que pagaste.','Confirm this matches what you paid.'):f.status==='confirmed'?tr('Verificado por ti','Verified by you'):f.status==='clear'?tr('Sin alertas de lectura','No reading alerts'):d.wholeReceipt?tr('Puede haber productos omitidos, importes desplazados o cargos mal clasificados. Compara la lista completa con la foto y corrígela antes de confirmar.','Items may be missing, prices shifted or charges misclassified. Compare the entire list with the photo and correct it before confirming.'):f.risk?tr('La fila puede estar inclinada: comprueba en la foto que este dato pertenece a este producto o concepto.','The row may be tilted: check on the photo that this value belongs to this item or charge.'):d.mandatory&&d.kind==='quantity'?tr('Cantidad que requiere verificación independiente. Comprueba el recibo original aunque los totales coincidan.','Quantity needs independent verification. Check the original receipt even when totals match.'):tr('Comprueba este dato en la factura original.','Check this field against the original receipt.');
 }
 // Toggle button: the excerpt is decoded once on demand, then only shown or hidden.
 function previewButton(box,getSpans){
  let loaded=false;const previewHost=el('div',{class:'smart-previews'});
  const preview=btn(tr('Ver fragmento de la factura','View receipt excerpt'),()=>{
   const open=previewHost.hidden||!loaded;
   previewHost.hidden=!open;preview.textContent=open?tr('Ocultar fragmento','Hide excerpt'):tr('Ver fragmento de la factura','View receipt excerpt');
   preview.setAttribute('aria-expanded',String(open));
   if(open&&!loaded){loaded=true;cropPreview(getSpans(),previewHost,state.bundle);}
  });
  preview.setAttribute('aria-expanded','false');box.append(preview,previewHost);
 }
 function fieldSpans(d,f){const rows=d.kind==='quantity'?[]:rowEvidence(d.trace),base=rows.length?rows:f.spans.length?f.spans:rowEvidence(d.trace);return [...base,...wrappedName(d)];}
 function hasEvidence(d,f){return !!state.bundle&&(f.spans.length>0||d.kind!=='structure'&&rowEvidence(d.trace).length>0);}
 function editRow(d,f,box,row){
  const inp=input(f.draft,tr('Valor correcto','Correct value'),d.kind==='quantity'?'numeric':'decimal');
  inp.oninput=()=>{f.draft=inp.value;};row.append(inp,btn(tr('Confirmar cambio','Confirm change'),()=>correction(d,f)),btn(tr('Cancelar','Cancel'),()=>{f.editing=false;f.error='';render();}));
  if(f.error)box.append(el('p',{class:'bad'},f.error));
 }
 function incorrectButton(d,f,label){const no=btn(label||tr('Incorrecto','Incorrect'),()=>{f.editing=true;f.draft=d.value===null?'':d.kind==='quantity'?String(d.value):dec(d.value);render();focusReview(d.key,true);});no.className='smart-no';return no;}
 function showProductOffer20(host){
  const offer=state?.productOffer20;if(!offer)return;
  const valid=()=>validProductOffer20(offer,state,BillocateEvidence.get($('raw').value),JSON.stringify(baseDraft()),importFailed||!!pendingFormat,items.some(it=>it.assigned?.length));
  if(!valid()){state.productOffer20=null;return;}
  const box=el('div',{class:'smart-item',id:'smart-product-proposal20','data-state':'pending'});
  box.append(el('strong',{},offer.summary21?tr('Otra lectura de productos y resumen','Alternative reading of items and summary'):tr('Otra interpretación de los productos','Alternative reading of items')),
   el('p',{class:'warn'},offer.summary21?tr('Compara todos los importes con la foto. Nada cambia sin tu autorización. Propina y cargos se conservan.','Compare every amount with the photo. Nothing changes without approval. Tip and fees stay unchanged.'):tr('Compara con la foto. Nada se cambiará sin tu autorización. Los impuestos, propina, cargos y totales impresos se conservan.','Compare with the photo. Nothing changes without your approval. Tax, tip, fees and printed totals stay unchanged.')));
  if(offer.basis==='spatial-summary')box.append(el('p',{},tr('Algunos importes podrían estar en otra línea. Comprueba la columna de precios, el subtotal, el impuesto y el total.','Some amounts may be on another line. Check the price column, subtotal, tax and total.')));
  const old=el('details',{});old.append(el('summary',{},tr('Lista importada actualmente','Currently imported items')));
  for(const e of offer.p.items)old.append(el('div',{},e.qty+' × '+e.name+' — '+money(e.price)));
  box.append(old);
  // Keep uncommitted edits only with this live offer. Never restore approvals.
  const drafts=offer.drafts??=offer.list.map(e=>({name:e.name,qty:e.qty===null?'':String(e.qty)}));
  const fields=[];
  for(const [i,e] of offer.list.entries()){
   const row=el('div',{class:'smart-field'});
   row.append(el('span',{},tr('Línea '+(i+1)+' · Importe: ','Line '+(i+1)+' · Amount: ')+money(e.price)));
   const name=el('input',{type:'text',value:drafts[i].name,maxlength:'100','aria-label':tr('Nombre del producto '+(i+1),'Item name '+(i+1))});
   const qty=el('input',{type:'number',min:'1',max:'30',step:'1',value:drafts[i].qty,'aria-label':tr('Cantidad del producto '+(i+1),'Item quantity '+(i+1)),placeholder:tr('Cantidad','Quantity')});
   row.append(name,qty,el('small',{},e.qty===null?tr('Introduce la cantidad que figura en la foto.','Enter the quantity printed in the photo.'):tr('Comprueba la cantidad sugerida.','Verify the suggested quantity.')));
   fields.push({name,qty});box.append(row);
  }
  if(offer.zero.length)box.append(el('small',{},tr('Líneas sin coste conservadas: ','Zero-price lines kept: ')+offer.zero.map(x=>x.name).join(', ')));
  if(offer.promoted.length)box.append(el('small',{},tr('Líneas sin coste que ahora figuran con importe: ','Zero-price lines now included with an amount: ')+offer.promoted.map(x=>x.name).join(', ')));
  box.append(el('p',{},tr('Suma de productos propuesta: ','Proposed item sum: ')+money(offer.sum)));
  if(offer.summary21)for(const [k,label] of [['sub',tr('Subtotal','Subtotal')],['tax',tr('Impuesto','Tax')],['total',tr('Total impreso','Printed total')]]){
   box.append(el('p',{},label+': '+(offer.p[k]===null?tr('No detectado','Not detected'):money(offer.p[k]))+' → '+money(offer.summary21[k])));
  }
  const summaryOk=offer.summary21?el('input',{type:'checkbox','aria-label':tr('Verifiqué subtotal, impuesto y total en la foto','I verified subtotal, tax and total in the photo')}):null;
  if(summaryOk){const l=el('label',{});l.append(summaryOk,document.createTextNode(tr(' Verifiqué subtotal, impuesto y total en la foto.',' I verified subtotal, tax and total in the photo.')));box.append(l);}
  const ok=el('input',{type:'checkbox','aria-label':tr('Comparé los nombres, cantidades e importes con el recibo','I compared names, quantities and amounts with the receipt')});
  const label=el('label',{});label.append(ok,document.createTextNode(tr(' Comparé los nombres, cantidades e importes con el recibo.',' I compared names, quantities and amounts with the receipt.')));box.append(label);
  const error=el('small',{class:'bad','role':'status'});
  const result=()=>buildProductResult20(offer,fields.map(x=>x.name.value),fields.map(x=>x.qty.value));
  const apply=btn(offer.summary21?tr('Usar productos y resumen propuestos','Use proposed items and summary'):tr('Usar esta lista de productos','Use this item list'),()=>{
   if(busy||!valid()||!ok.checked||(summaryOk&&!summaryOk.checked))return;
   const next=result();if(!next){error.textContent=tr('Comprueba nombres y cantidades.','Check names and quantities.');return;}
   state.productOffer20=null;installReceipt(next,true,offer.bundle,null,false);focusReview();
  });
  const keep=btn(tr('Conservar la lista actual','Keep current list'),()=>{if(state?.productOffer20!==offer)return;state.productOffer20=null;render();focusReview();});
  const sync=()=>{apply.disabled=busy||!valid()||!ok.checked||(summaryOk&&!summaryOk.checked)||!result();};
  for(const [i,x] of fields.entries()){x.name.oninput=x.qty.oninput=()=>{drafts[i]={name:x.name.value,qty:x.qty.value};ok.checked=false;sync();};}ok.onchange=sync;if(summaryOk)summaryOk.onchange=sync;
  sync();const actions=el('div',{class:'smart-actions'});actions.append(apply,keep);box.append(error,actions);host.append(box);
 }

 function nameReview(box){
  if(state.netSubtotal)box.append(el('small',{},tr('Comprueba que el descuento se aplicó una sola vez en el subtotal.','Check that the discount was applied only once in the subtotal.')));
  if(state.changedNames?.length)box.append(el('small',{},tr('Comprueba estos nombres unidos: ','Check these joined names: ')+state.changedNames.join(' · ')));
 }
 function show(desc){
  const host=$('smartReview');host.replaceChildren();host.hidden=!state;if(!state)return;
  const stillVerified=state.verified&&state.bundle&&state.bundle===BillocateEvidence.get($('raw').value)&&
   state.original===JSON.stringify(baseDraft())&&reconciles();
  host.dataset.verified=String(!!stillVerified);
  // Alerts stay open; everything read without alerts goes in a list that is closed by default
  // and keeps its open/closed state across re-renders. Each product (amount + quantity) is ONE card
  // with one excerpt and one "Correct" for the whole product (Juan, Beta 1.16).
  const paired=summaryPair(desc);
  const groupOf=k=>paired&&(k==='printedSub'||k==='tax')?'summary':(String(k).match(/^(g\d+)-(?:price|qty)$/)||[])[1];
  const pendingFields=desc.filter(d=>state.fields.get(d.key).status==='pending'),pending=pendingFields.length;
  const pendGroups=new Set(pendingFields.map(d=>groupOf(d.key)).filter(Boolean));
  const alerts=pendingFields.filter(d=>d.key!=='printedTotal'&&!groupOf(d.key)).length+pendGroups.size;
  const groupCount=new Set(desc.map(d=>groupOf(d.key)).filter(Boolean)).size,okCount=desc.filter(d=>d.key!=='printedTotal'&&!groupOf(d.key)&&state.fields.get(d.key).status!=='pending').length+groupCount-pendGroups.size;
  const mismatch=mismatchNotice(null);
  const joint=finalPair();
  const status=joint?tr('Último paso: revisa los productos, los cargos y el total pagado.','Final step: review the items, charges and paid total.'):stillVerified&&!pending&&!mismatch?tr('Factura verificada.','Receipt verified.'):alerts?tr(alerts+(alerts===1?' dato necesita':' datos necesitan')+' tu revisión.',alerts+(alerts===1?' item needs':' items need')+' your review.'):mismatch?tr('Los importes no cuadran todavía.','The amounts do not add up yet.'):pending?tr('Todos los productos se escanearon sin alertas. Solo confirma el total pagado.','All items were scanned with no alerts. Just confirm the paid total.'):tr('Todo verificado.','Everything verified.');
  host.append(el('h3',{tabindex:'-1'},tr('Revisión inteligente','Smart Review')),el('p',{class:alerts||mismatch?'warn':'good',role:'status','aria-live':'polite','aria-atomic':'true'},status));
  const proposal=state.offer;
  if(proposal){
   const valid=()=>state?.offer===proposal&&state.bundle&&BillocateEvidence.get($('raw').value)===state.bundle&&
    !importFailed&&!pendingFormat&&JSON.stringify(baseDraft())===proposal.snapshot&&
    [...state.fields.values()].every(f=>!f.editing&&f.status!=='confirmed');
   if(valid()){
    const box=el('div',{class:'smart-item',id:'smart-grouping','data-state':'pending'});
    box.append(el('strong',{},tr('¿Agrupar las unidades?','Group these units?')),
     el('p',{},tr('El precio unitario parece incluido en el importe del producto.','The line amount appears to include the unit price.')));
    for(const detail of proposal.details)box.append(el('div',{},detail));
    const actions=el('div',{class:'smart-actions'});
    actions.append(btn(tr('Agrupar','Group'),()=>{
     if(!valid()||busy)return render();
     installReceipt(proposal.result,true,state.bundle,null);focusReview();
    }),btn(tr('Mantener por separado','Keep separate'),()=>{
     if(state?.offer===proposal){state.offer=null;render();focusReview();}
    }));
    box.append(actions);host.append(box);
   }else state.offer=null;
  }
  showProductOffer20(host);
  mismatchNotice(host);mergeNotice(host);omittedNotice(host);
  const clear=el('details',{class:'smart-clear'});if(state.listOpen??mismatch)clear.open=true;
  clear.addEventListener('toggle',()=>{state.listOpen=clear.open;});
  clear.append(el('summary',{},tr('Ver productos e importes leídos ('+okCount+')','View items and amounts read ('+okCount+')')));
  clear.append(el('p',{class:'hint'},tr('Leídos con seguridad o verificados por ti. Puedes ver el fragmento de cada uno y marcarlo para revisar.','Read confidently or verified by you. You can view each excerpt and mark it for review.')));
  let totalBox=null;const done=new Set();
  for(const d of desc){
   if(done.has(d.key))continue;
   const gk=groupOf(d.key);
   if(gk){
    const members=desc.filter(x=>groupOf(x.key)===gk);members.forEach(x=>done.add(x.key));
    const isPending=pendGroups.has(gk),card=el('div',{class:'smart-item',id:'smart-item-'+gk,'data-state':isPending?'pending':members.every(x=>state.fields.get(x.key).status==='confirmed')?'confirmed':'clear'});
    const summary=gk==='summary';
    if(summary)members.sort((a,b)=>Number(a.key==='tax')-Number(b.key==='tax'));
    card.append(el('strong',{class:'smart-item-name'},summary?tr('Subtotal e impuestos','Subtotal and tax'):d.itemName||''));
    const possible8=!summary&&nameHint8(state,gk,d.itemName||'');
    if(possible8)card.append(el('small',{'data-name8':gk},tr('Posible nombre completo · ','Possible full name · ')+possible8));
    const grid=el('div',{class:'smart-item-values'});card.append(grid);
    let editing=false;
    for(const m of members){
     const f=state.fields.get(m.key),box=el('div',{class:'smart-field smart-sub',id:'smart-'+m.key,'data-state':f.status});
     box.append(el('span',{class:'smart-sub-label'},summary?m.label:m.kind==='quantity'?tr('Cantidad','Quantity'):tr('Importe','Amount')),el('span',{class:'smart-value'},m.value===null?tr('No disponible','Unavailable'):m.kind==='quantity'?String(m.value):money(m.value)));
     const row=el('div',{class:'smart-actions'});
     if(f.editing){editing=true;editRow(m,f,box,row);}
     else if(f.status==='pending'&&m.set)row.append(incorrectButton(m,f,summary?tr('Corregir ','Fix ')+m.label:m.kind==='quantity'?tr('Corregir cantidad','Fix quantity'):tr('Corregir importe','Fix amount')));
     else if(f.status!=='pending')box.append(el('small',{},f.status==='confirmed'?tr('Verificado por ti','Verified by you'):tr('Sin alertas','No alerts')));
     if(row.children.length)box.append(row);
     grid.append(box);
    }
    const flagged=members.filter(m=>state.fields.get(m.key).status==='pending');
    const reasons=[...new Set(flagged.map(m=>reasonText(m,state.fields.get(m.key),false)))];
    reasons.forEach(r=>card.append(el('small',{class:'smart-reason'},r)));
    if(flagged.some(m=>state.fields.get(m.key).spans.some(x=>x.wholeRow)))card.append(el('small',{},tr('Se muestra la línea completa: no se identificó un número de unidades separado.','Full line shown: no separate quantity token was identified.')));
    if(members.some(m=>hasEvidence(m,state.fields.get(m.key))))previewButton(card,()=>{const all=members.flatMap(m=>fieldSpans(m,state.fields.get(m.key)));return all.filter((x,i)=>all.findIndex(y=>y.photoIndex===x.photoIndex&&y.x0===x.x0&&y.y0===x.y0&&y.x1===x.x1&&y.y1===x.y1)===i);});
    const row=el('div',{class:'smart-actions'});
    if(isPending&&!editing){
     const captured=flagged.map(m=>[m,state.fields.get(m.key)]);
     const snapshot=summary?JSON.stringify(baseDraft()):null;
     const yes=btn(summary?tr('Confirmo subtotal e impuestos','Confirm subtotal and tax'):flagged.length>1?tr('Correcto (importe y cantidad)','Correct (amount and quantity)'):tr('Correcto','Correct'),()=>{
      if(summary&&(busy||!card.isConnected||!summaryPair(desc)||snapshot!==JSON.stringify(baseDraft())))return;
      if(captured.some(([m,f])=>state?.fields.get(m.key)!==f||f.status!=='pending'||m.value===null))return;
      const fs=captured;
      fs.forEach(([,f])=>{f.status='confirmed';f.error='';f.editing=false;});invalidate();focusReview(flagged[0].key);
     });
     yes.className='smart-yes';yes.disabled=flagged.some(m=>m.value===null);row.append(yes);
    }else if(!isPending){
     row.append(btn(tr('Marcar para revisar','Mark for review'),()=>{members.forEach(m=>{state.fields.get(m.key).status='pending';});invalidate();}));
    }
    if(row.children.length)card.append(row);
    (isPending?host:clear).append(card);
    continue;
   }
   const f=state.fields.get(d.key),confirmKind=d.key==='printedTotal',box=el('div',{class:confirmKind?'paid-field':'smart-field',id:'smart-'+d.key,'data-state':f.status,...(confirmKind?{'data-kind':'confirm'}:{})});
   if(joint&&d.wholeReceipt)continue;
   if(joint&&confirmKind){
    const layout=desc.find(x=>x.wholeReceipt),lf=state.fields.get(layout.key);
    const note=el('div',{id:'smart-receipt-layout','data-state':'pending',class:'warn'});
    note.append(el('strong',{},layout.label),el('small',{},reasonText(layout,lf,false)));
    nameReview(note);
    const summary=el('ul',{class:'smart-final-lines'});
    for(const line of desc){
     if(line.wholeReceipt||line.kind==='quantity'||line.key==='printedTotal'||line.optional||line.unprintedZero)continue;
     const qty=line.key.endsWith('-price')?desc.find(x=>x.key===line.key.replace(/-price$/,'-qty')):null;
     const title=qty?qty.value+' × '+line.itemName:line.label;
     summary.append(el('li',{},title+' · '+money(line.value)));
    }
    note.append(summary);
    box.append(note);
   }
   const val=d.kind==='structure'?'':d.value===null?tr('No disponible','Unavailable'):money(d.value);
   box.append(el('strong',{},d.label),el('span',{class:'smart-value'},val));
   box.append(el('small',{},reasonText(d,f,confirmKind)));
   if(d.wholeReceipt&&f.status==='pending')nameReview(box);
   if(hasEvidence(d,f))previewButton(box,()=>fieldSpans(d,f));
   const row=el('div',{class:'smart-actions'});
   if(joint&&confirmKind){
    const layout=state.fields.get('receipt-layout'),snapshot=JSON.stringify(baseDraft());
    const yes=btn(tr('Revisé la factura y confirmo el total de ','I reviewed the receipt and confirm the total of ')+val,()=>{
     if(busy||!box.isConnected||state?.fields.get(d.key)!==f||state.fields.get('receipt-layout')!==layout||
        !finalPair()||snapshot!==JSON.stringify(baseDraft()))return;
     for(const field of [layout,f]){field.status='confirmed';field.error='';}
     invalidate();focusReview(d.key);
    });
    yes.className='smart-yes';yes.dataset.joint='true';
    row.append(yes,incorrectButton(d,f));
   }else if(f.editing)editRow(d,f,box,row);
   else if(f.status==='pending'){
    const yes=btn(d.wholeReceipt?tr('Revisé toda la factura','I reviewed the entire receipt'):d.optional?tr('No figura en la factura','Not printed'):tr('Correcto','Correct'),()=>confirmed(d,f));yes.className='smart-yes';yes.disabled=d.value===null&&!d.optional||d.wholeReceipt&&!items.length;
    row.append(yes);
    if(d.set)row.append(incorrectButton(d,f));
   }else{
    row.append(btn(tr('Marcar para revisar','Mark for review'),()=>{f.status='pending';invalidate();}));
   }
   box.append(row);if(confirmKind){totalBox=box;continue;}
   (f.status==='pending'?host:clear).append(box);
  }
  if(totalBox){
   const payment=document.getElementById('paymentConfirmation');
   if(payment?.parentElement){payment.hidden=false;payment.replaceChildren(totalBox);}
   else host.append(totalBox);
  }
  if(okCount)host.append(clear);

 }

 // Only suggest printed numbers. A matching sum never authorizes a field.
 function arithmeticPair(text){
  const values=[];
  for(const line of text.split(/\r?\n/)){
   const m=/(?:^|[^\d.,])(\(?-?\$?\s?S?(\d{1,5})[.,](\d{2})\)?-?)\s*[A-Z]{0,2}\s*$/.exec(line);
   if(!m||/^[-\d:\s/APM]*\d{1,2}:\d{2}\s*$/.test(line.slice(0,m.index)))continue;
   values.push((Number(m[2])*100+Number(m[3]))*(/[()-]/.test(m[1])?-1:1));
   if(values.length>400)return null;
  }
  const pairs=new Map();
  for(let j=1;j<values.length-1;j++){
   const sub=values[j];if(sub<=0)continue;
   let sum=0,start=j;
   while(start>0){sum+=values[--start];if(sum===sub)break;}
   if(sum!==sub)continue;
   const additions=[{v:0,count:0}];
   for(let k=j+1;k<Math.min(values.length,j+8);k++){
    const total=values[k];
    for(const {v,count} of additions.slice()){
     if(total>0&&sub+v===total){
      const score=(j-start>=2?100:0)+(count?30:0)-(k-j)-5*count;
      const key=sub+','+total;
      if(!pairs.has(key)||pairs.get(key).score<score)pairs.set(key,{sub,total,score});
     }
     if(count<3&&Math.abs(total)<sub)additions.push({v:v+total,count:count+1});
    }
   }
  }
  const [best,next]=[...pairs.values()].sort((a,b)=>b.score-a.score);
  return next&&next.score>=best.score-5?null:best;
 }
  // Only enrich an initial photo import. Never change a line amount or the
  // printed total. Keep inferred fields pending even if arithmetic matches.
  // Exact, adjacent order total / tip / paid total. A suggestion table
  // or an isolated percentage cannot establish that a tip was charged.
 // The OCR can put the amount immediately above its tax label. Recover
 // evidence only from a unique, contiguous subtotal-to-total block.
 function adjacentTax(p,b){
  const t=p.sourceTrace;
  if(!t?.sub?.direct||!t.total?.direct||t.tax?.direct||t.tax?.records?.length||!p.tax||
     p.tip||p.fees.length||p.reviewInferred||!balances(p)||b.photos?.length!==1)return;
  const matches=[...b.text.matchAll(/^[ \t]*sub[ -]?total:?[ \t]+\$?(\d+\.\d\d)[ \t]*\n[ \t]*\$?(\d+\.\d\d)[ \t]*\n[ \t]*tax(?: +1)?:?[ \t]*\n[ \t]*total:?[ \t]+\$?(\d+\.\d\d)[ \t]*$/gim)];
  if(matches.length!==1||b.text.match(/\btax\b/gi)?.length!==1)return;
  const m=matches[0],c=s=>Number(s.replace('.',''));
  if(c(m[1])!==p.sub||c(m[2])!==p.tax||c(m[3])!==p.total)return;
  const start=m.index+m[0].indexOf(m[2],m[0].indexOf('\n')),end=start+m[2].length;
  const lines=classify(b),label=[...(lines?.values()||[])].find(x=>/^tax(?: +1)?:?$/i.test(x?.text?.trim()));
  const value=[...(lines?.values()||[])].find(x=>x&&x.start<=start&&x.end>=end);
  if(value?.label!=='TAX'||label?.label!=='TAX'||!(label.p>=.9&&value.minConf>=THRESHOLD)||value.risk||label.risk)return;
  t.tax={value:p.tax,records:[{token:{start,end},rows:[{start,end}]}],direct:true};
 }
 // Only suggest alternative printed amounts on a single scan. Keep them pending.
 function reconcileColumns(p,b){
  const t=p.sourceTrace;
  if(!b||b.photos?.length!==1||!t?.sub?.direct||!t.total?.direct||p.paymentTotal!==undefined||
     p.reviewInferred||p.fees.length||p.tip||p.items.length>60||!(p.total>0&&p.sub>0))return;
  const rows=b.text.split('\n').map(s=>s.trim().replace(/\s+/g,' '));
  const gross=p.items.reduce((n,x)=>n+x.price,0),c=s=>Number(s.replace('.',''));
  const inferred=(value,source)=>({value,source,direct:false,records:[],reviewInferred:true});
  const mark=()=>{p.reviewRequired=p.structureReview=p.reviewInferred=p.summaryInferred=true;};
  // Unit price excludes tax but the value column includes it.
  if(gross===p.total&&p.tax>0&&t.tax?.direct&&p.sub+p.tax===p.total){
   const header=rows.findIndex(s=>/^item price qty value$/i.test(s));
   const rate=rows.map(s=>/^(?:[A-Z]{2} )?Tax (\d{1,2}(?:\.\d{1,3})?)%:? \$?(\d+\.\d\d)$/i.exec(s)).filter(Boolean);
   if(header<0||rate.length!==1||c(rate[0][2])!==p.tax||Math.round(p.sub*Number(rate[0][1])/100)!==p.tax)return;
   const lines=rows.slice(header+1).filter(s=>s&&!/^[- ]+$/.test(s));
   const values=p.items.map((x,i)=>{
    const m=/^(.+?) \$(\d{1,6}\.\d\d) [x×](\d{1,2}) \$(\d{1,6}\.\d\d)$/i.exec(lines[i]);
    if(!m||+m[3]!==x.qty||c(m[4])!==x.price||![m[1],m[1]+' $'+m[2]].includes(x.name))return null;
    const amount=c(m[2])*x.qty;
    return amount>0&&Math.round(amount*(1+Number(rate[0][1])/100))===x.price?amount:null;
   });
   if(!values.every(Boolean)||values.reduce((a,v)=>a+v,0)!==p.sub)return;
   p.items.forEach((x,i)=>{x.price=values[i];x.reviewInferred=true;t.items[i].price=inferred(x.price,'unit');});
   mark();return;
  }
  const tail=rows.join('\n');
  // Two department subtotals are not an overall printed subtotal.
  const parts=/^Bar Subtotal: \$?(\d+\.\d\d)\nFood Subtotal: \$?(\d+\.\d\d)\n([A-Z]{2} State): \$?(\d+\.\d\d)\nTOTAL: \$?(\d+\.\d\d)$/im.exec(tail);
  if(parts&&!p.tax&&c(parts[1])>0&&c(parts[2])===p.sub&&c(parts[1])+p.sub===gross&&
     c(parts[4])>0&&gross+c(parts[4])===p.total&&c(parts[5])===p.total&&rows.filter(s=>/sub ?total/i.test(s)).length===2){
   for(const x of p.items)if(x.qty>1)x.reviewInferred=true;
   p.sub=null;t.sub=inferred(null,'departments');p.tax=c(parts[4]);t.tax=inferred(p.tax,'state');mark();return;
  }
  // A noisy sign is ambiguous. Require an independent explanation of the
  // charge, and verify both its rate and the tax on the adjusted base.
  const m=/^Subtotal \$?(\d+\.\d\d)\n1 Service Fee \(-([1-9]\d?)%\) --(\d+\.\d\d)T\nSales Tax \((\d+(?:\.\d+)?)%\) \$?(\d+\.\d\d)\nTotal \$?(\d+\.\d\d)$/im.exec(tail);
  if(m&&gross===p.sub&&c(m[1])===gross&&c(m[3])>0&&Math.round(gross*Number(m[2])/100)===c(m[3])&&
     c(m[5])===p.tax&&Math.round((gross+c(m[3]))*Number(m[4])/100)===p.tax&&
     gross+c(m[3])+p.tax===p.total&&c(m[6])===p.total&&
     tail.toLowerCase().includes('includes a '+m[2]+'% service charge')&&/tax on\s+the service charge/i.test(tail)){
   p.fees.push({name:'Service Fee',type:'fixed',mode:'proportional',value:c(m[3])});
   t.fees.push(inferred(c(m[3]),'sign'));mark();
  }
 }
  function reviewDetails(p,b){
   const t=p.sourceTrace;
   if(!b||b.photos?.length!==1||!t?.sub?.direct||!t.total?.direct||p.paymentTotal!==undefined||
      p.formatChoices||p.reviewInferred||p.items.length>60||p.fees.some(f=>f.type!=='fixed')||!(p.total>0&&p.sub>0))return;
   const rows=b.text.split('\n').map(x=>x.trim().replace(/\s+/g,' '));
   const gross=p.items.reduce((n,x)=>n+x.price,0),net=gross+p.fees.reduce((n,x)=>n+x.value,0);
   const before=net+p.tax,amount=s=>Number(s.replace(/[.,]/,''));
   if(p.sub!==gross&&p.sub!==gross+p.fees.reduce((n,x)=>n+Math.min(0,x.value),0))return;
   if(!p.tip&&p.total>before&&!t.tip?.records?.length&&
      rows.filter(s=>/\b(?:tips?|gratuity|propina)\b/i.test(s)).length===1&&
      !/\b(?:suggested|recommended|optional|guide|sugerida|opcional)\b/i.test(b.text)){
    const i=rows.findIndex(s=>/^\d{1,2}(?:[.,]\d{1,2})?% (?:tips?|propina):? /i.test(s));
    const order=/^order total:? \$?(\d+[.,]\d{2})$/i.exec(rows[i-1]);
    const tip=/^(\d{1,2}(?:[.,]\d{1,2})?)% (?:tips?|propina):? \$?(\d+[.,]\d{2})$/i.exec(rows[i]);
    const paid=/^total:? \$?(\d+[.,]\d{2})$/i.exec(rows[i+1]);
    if(order&&tip&&paid&&amount(order[1])===before&&amount(paid[1])===p.total&&
       before+amount(tip[2])===p.total&&[gross,p.sub].some(n=>Math.round(n*Number(tip[1].replace(',','.'))/100)===amount(tip[2]))){
     // Reconciling with an inferred tip must not clear multi-unit checks.
     for(const x of p.items)if(x.qty>1)x.reviewInferred=true;
     p.tip=amount(tip[2]);t.tip={value:p.tip,direct:false,records:[],reviewInferred:true};
     p.reviewRequired=p.structureReview=p.reviewInferred=p.summaryInferred=true;
    }
    return;
   }
   const list=p.items.map((x,i)=>({x,i})).filter(({x})=>x.price>0),path=b.path14;
   if(before+p.tip!==p.total||!Array.isArray(path)||path.length!==list.length||
      !path.every((e,j)=>e.price===list[j].x.price&&!e.retry17&&typeof e.text==='string'))return;
   let units=p.items.reduce((s,x)=>s+x.qty,0);
   for(const [j,{x,i}] of list.entries()){
    const e=path[j],trace=t.items[i],rs=trace.price?.records;
    if(!trace.price?.direct||rs.length!==1||rs[0].rows.length!==1)continue;
    const row=rs[0].rows[0],k=b.text.slice(0,row.start).split('\n').length-1;
    const next=rows[k+1]||'',prev=rows[k-1]||'';
    const prefix=/^([1-9]|[12]\d|30) (.+)$/.exec(e.text.trim());
    const name=prefix?prefix[2]:e.text.trim(),qty=prefix?Number(prefix[1]):x.qty;
    if(!name||name.length>100||!/[\p{L}]{2}/u.test(name))continue;
    let label=x.name,n=x.qty;
    const unit=/^([2-9]|[12]\d|30) @ \$?(\d+[.,]\d{2})\/(?:each|ea|\d+ (?:oz|ml|g))$/i.exec(next);
    if(unit&&x.qty===1&&name===x.name&&qty===1&&Number(unit[1])*amount(unit[2])===x.price)n=Number(unit[1]);
    if(name!==x.name&&qty===x.qty&&name.length>x.name.length&&
       (e.proofName17||e.margin>=2.5)&&!list.some(y=>y.x.name===name)){
     const tail=[next,next+' '+(rows[k+2]||'')].find(s=>s&&x.name+' '+s===name);
     const head=prev&&prev+' '+x.name===name?prev:'';
     const fragment=tail||head;
     if(fragment&&/^[\p{L} '&-]+$/u.test(fragment)&&
        !/^(?:no|extra|without|add|with|hold|sin|con|sides?|plain|specials|drinks|desserts|menu|regular|large|small|medium|well done|on the side)\b/i.test(fragment)&&
        !list.some(y=>y.x.name===fragment))label=name;
    }
    // Wrapped modifier lists require both the printed quantity and the
    // alternate layout's explicit wrapped-group evidence.
    if(e.wrappedGroup18&&e.proofName17&&prefix&&prev.startsWith(e.text+',')&&prev.endsWith(',')&&
       /^\d+ .+,/.test(rows[k])&&x.name.includes(',')&&x.price%qty===0){label=name;n=qty;}
    if((label!==x.name||n!==x.qty)&&units+n-x.qty<=500){
     if(n===x.qty&&label!==x.name){
      // Only the label changed. Keep the original quantity evidence and
      // require review of the new label in the existing layout check.
      x.name=label;x.nameAdjusted=true;p.reviewRequired=p.structureReview=p.reviewInferred=true;continue;
     }
     units+=n-x.qty;x.name=label;x.qty=n;x.reviewInferred=true;
     trace.quantity={...trace.quantity,direct:false,tokens:[],value:n,reviewInferred:true};
     p.reviewRequired=p.structureReview=p.reviewInferred=true;
    }
   }
  }
  function reviewPrintedColumns(p,b){
   const t=p.sourceTrace;
   if(!b||b.photos?.length!==1||!t?.sub?.direct||!t.total?.direct||p.paymentTotal!==undefined||
      p.formatChoices||p.items.length>60||p.fees.some(f=>f.type!=='fixed')||!(p.total>0&&p.sub>0))return;
   const sum=xs=>xs.reduce((s,x)=>s+x,0);
   const net=sum(p.items.map(x=>x.price)),fees=sum(p.fees.map(x=>x.value));
   if(net!==p.sub&&net+sum(p.fees.map(x=>Math.min(0,x.value)))!==p.sub)return;
   const gap=p.total-net-fees-p.tax-p.tip;
   const printed=s=>Number(s.replace(/[.,]/,''));
   const rows=b.text.split('\n'),clean=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
   if(gap>0&&net===p.sub){
    const unused=rows.map(x=>x.trim()).filter(x=>p.notes.includes('Línea sin clasificar: '+x));
    const taxes=unused.map(x=>/^add[- ]on tax (food|bev(?:erage)?|alcohol|liquor)\s+\$?(\d{1,6}[.,]\d\d)$/i.exec(x)).filter(Boolean);
    const charges=unused.map(x=>/^((?:[A-Z]\.\s+)?service charge\s+(\d{1,2}(?:[.,]\d{1,2})?)%)\s+\$?(\d{1,6}[.,]\d\d)$/i.exec(x)).filter(Boolean);
    const between=x=>{
     const pos=b.text.indexOf(x);
     return pos>=0&&pos===b.text.lastIndexOf(x)&&t.sub.records[0]?.token?.end<=pos&&pos+x.length<=t.total.records.slice(-1)[0]?.token?.start;
    };
    if(taxes.length&&!charges.length&&taxes.every(m=>between(m[0]))&&
       new Set(taxes.map(m=>clean(m[1]))).size===taxes.length&&sum(taxes.map(m=>printed(m[2])))===gap){
     p.tax+=sum(taxes.map(m=>printed(m[2])));t.tax={value:p.tax,direct:false,records:[],reviewInferred:true};
     p.reviewRequired=p.structureReview=p.reviewInferred=p.summaryInferred=true;
    }else if(!taxes.length&&charges.length===1&&!p.fees.length){
     const m=charges[0],rate=Number(m[2].replace(',','.'));
     if(between(m[0])&&printed(m[3])===gap&&Math.round(net*rate/100)===gap&&
       rows.filter(x=>/service charge/i.test(x)).length===1){
      p.fees.push({name:m[1],value:printed(m[3]),type:'fixed',mode:'proportional'});
      t.fees.push({value:printed(m[3]),direct:false,records:[],reviewInferred:true});
      p.reviewRequired=p.structureReview=p.reviewInferred=p.summaryInferred=true;
     }
    }
    return;
   }
   const path=b.path14;
   if(gap!==0||!Array.isArray(path)||path.length!==p.items.length||
      !path.every((e,i)=>e.price===p.items[i].price&&e.price>0&&typeof e.text==='string'&&!e.retry17))return;
   const direct=p.items.map((x,i)=>{
    const trace=t.items[i]?.price,r=trace?.records?.[0]?.rows;
    if(!trace?.direct||r?.length!==1||trace.records.length!==1)return null;
    const line=b.text.slice(r[0].start,r[0].end);
    return {line,prev:b.text.slice(0,r[0].start).trimEnd().split('\n').pop().trim()};
   });
   // A bare trailing number is ambiguous. Require a consistent separate
   // column across the entire list and a second reading of every label.
   const columns=direct.map(d=>d&&/^\s*([\p{L}][\p{L} '&-]+?)\s{3,}([1-9]|[12]\d|30)\s{3,}\$?(\d{1,6}[.,]\d\d)\s*$/u.exec(d.line));
   const aligned=columns.length>=2&&columns.every((m,i)=>m&&clean(m[1])===clean(path[i].text)&&
    clean(p.items[i].name)===clean(m[1]+' '+m[2])&&p.items[i].qty===1&&
    printed(m[3])===p.items[i].price&&p.items[i].price%Number(m[2])===0&&
    Math.abs(m[0].search(/\d/)-columns[0][0].search(/\d/))<=1);
   const table=rows.some(x=>/^\s*qty\s+name\s+(?:u\/p|unit price)\s+price\s*$/i.test(x));
   let units=sum(p.items.map(x=>x.qty));
   for(const [i,x] of p.items.entries()){
    const d=direct[i];if(!d)continue;
    let name=x.name,qty=x.qty;
    if(aligned){name=columns[i][1].trim();qty=Number(columns[i][2]);}
    else if(table&&x.qty===1&&/^(?:[2-9]|[12]\d|30)$/.test(d.prev)){
     const m=/^\s*(.+?)\s+\$(\d+[.,]\d\d)\s{2,}\$?(\d+[.,]\d\d)\s*$/.exec(d.line);
     if(m&&clean(m[1])===clean(path[i].text)&&clean(x.name)===clean(m[1]+' $'+m[2])&&
        printed(m[2])*Number(d.prev)===x.price&&printed(m[3])===x.price){name=m[1].trim();qty=Number(d.prev);}
    }
    if(!aligned&&name===x.name&&Array.isArray(b.role8)){
     const hint=nameHint8ForScan(b,p.items,x.name);
     if(hint&&clean(hint)===clean(path[i].text)&&!p.items.some(y=>clean(y.name)===clean(hint)))name=hint;
    }
    if((name!==x.name||qty!==x.qty)&&units+qty-x.qty<=500){
     units+=qty-x.qty;x.name=name;x.qty=qty;x.reviewInferred=true;
     const q=t.items[i].quantity;
     t.items[i].quantity={...q,direct:false,reviewInferred:true,value:qty,tokens:[]};
     p.reviewRequired=p.structureReview=p.reviewInferred=true;
    }
   }
  }
 parseReceipt=function(text,forced=null,withTrace=false){
  const scanned=scanCandidate||!!BillocateEvidence.get(text);
  let p=baseParse(text,forced,withTrace||scanned);
  // A split currency token "$32 00" is eligible only for a single quantity row,
  // with an exact subtotal discrepancy and matching independent printed total.
  // Replacing one separator keeps every source offset intact.
  if(scanned&&p.sourceTrace?.sub?.direct&&p.sourceTrace.total.direct&&!p.formatChoices&&!balances(p)){
   const split=[...text.matchAll(/^\s*\d{1,2}\s*[x×]\s+[^\n$]+\$(\d{1,4}) (\d{2})[ \t]*$/gim)];
   if(split.length===1){
    const m=split[0],pos=m.index+m[0].lastIndexOf('$')+1+m[1].length;
    const candidate=baseParse(text.slice(0,pos)+'.'+text.slice(pos+1),forced,true);
    const record=candidate.sourceTrace?.items.findIndex(t=>t.price.records.some(r=>r.token?.start<pos&&r.token.end>pos));
    if(record>=0&&balances(candidate)&&candidate.total===p.total&&candidate.sub===p.sub&&
       candidate.tax===p.tax&&candidate.tip===p.tip&&JSON.stringify(candidate.fees)===JSON.stringify(p.fees)&&
       JSON.stringify(candidate.items.filter((_,i)=>i!==record))===JSON.stringify(p.items))p=candidate;
   }
  }
  if(!scanned||p.formatChoices||!p.items.length)return p;
  reviewPrintedColumns(p,BillocateEvidence.get(text));
  reviewDetails(p,BillocateEvidence.get(text));
  reconcileColumns(p,BillocateEvidence.get(text));
  const scanEvidence=BillocateEvidence.get(text);
  if(scanEvidence)adjacentTax(p,scanEvidence);
  // If both readings already agree on every price, recover only the
  // displaced summary. Never replace the item list or the paid total.
  const path=scanEvidence?.path14,priced=p.items.filter(x=>x.price>0);
  if(!p.reviewInferred&&p.sourceTrace&&p.total>0&&Array.isArray(path)&&
     path.length===priced.length&&path.every((e,i)=>e.price===priced[i].price)&&
     (p.tax===p.total||p.sub===p.tax||p.tax===0||!p.sub)){
   const sum=priced.reduce((n,x)=>n+x.price,0),fixed=spatialSummary(p,scanEvidence,path,sum);
   if(fixed&&fixed.total===p.total&&fixed.sub!==p.sub){
    for(const key of ['sub','tax']){
     p[key]=fixed[key];
     p.sourceTrace[key]={value:p[key],direct:false,records:[],reviewInferred:true,source:'aligned'};
    }
    p.reviewRequired=p.structureReview=p.reviewInferred=p.summaryInferred=true;
   }
  }
  recoverSummary(p,BillocateEvidence.get(text));
  if(verified(p,BillocateEvidence.get(text)))return p;
  const pair=arithmeticPair(text);
  if(!pair)return p;
  if((p.total!==null&&p.total!==pair.total)||(p.sub!==null&&p.sub!==pair.sub)){
   p.reviewRequired=p.structureReview=true;
   p.notes.push('Los importes no coinciden con la suma. Comprueba el subtotal y el total.');
  }else if(p.paymentTotal===undefined){
   for(const key of ['sub','total'])if(p[key]===null){
    p[key]=pair[key];p.reviewRequired=true;
    p.notes.push(key==='sub'?'Subtotal sugerido por la suma. Compruébalo en la foto.':'Total sugerido por la suma. Compruébalo en la foto.');
   }
  }
  return p;
 };

 // A quantity detail can look like a second product. Only offer a grouping
 // for unambiguous adjacent printed rows and two independently printed totals.
 function quantityProposal(text,p){
  const trace=p.sourceTrace;
  if(!trace?.sub?.direct||!trace.total?.direct||p.formatChoices||p.paymentTotal!==undefined||
     !Number.isSafeInteger(p.sub)||p.sub<=0||!Number.isSafeInteger(p.total)||
     p.fees.some(f=>f.type!=='fixed'||!Number.isSafeInteger(f.value)))return null;
  const costs=p.fees.reduce((s,f)=>s+f.value,0);
  const discounts=p.fees.reduce((s,f)=>s+Math.min(f.value,0),0);
  const rows=text.split('\n'),items=p.items.map(x=>({...x})),traces=trace.items.slice(),details=[];
  const norm=x=>x.trim().replace(/\s+/g,' ').toUpperCase();
  let start=0;
  for(let j=0;j<rows.length;j++){
   const pos=start;start+=rows[j].length+1;
   const d=/^([2-9]|[12]\d|30)\s*[x×@]\s*\$?(\d{1,5})\.(\d{2})$/i.exec(rows[j].trim());
   if(!d)continue;
   const prev=j?rows[j-1]:'',a=/^(.+?)\s+\$?(\d{1,5})\.(\d{2})$/.exec(prev.trim());
   if(!a)return null;
   const n=+d[1],unit=100*d[2]+Number(d[3]),amount=100*a[2]+Number(a[3]);
   if(unit<=0||n*unit!==amount)return null;
   const onLine=(field,at,len)=>field?.direct&&field.records.length===1&&field.records[0].token?.start>=at&&field.records[0].token.end<=at+len;
   const matches=items.map((x,k)=>k).filter(k=>k>0&&/^[x×@]$/i.test(items[k].name)&&items[k].price===unit&&items[k].qty===n&&
    items[k-1].qty===1&&items[k-1].price===amount&&norm(items[k-1].name)===norm(a[1])&&
    onLine(traces[k]?.price,pos,rows[j].length)&&onLine(traces[k-1]?.price,pos-prev.length-1,prev.length));
   if(matches.length!==1)return null;
   const k=matches[0],product=traces[k-1].price;
   const at=pos+rows[j].search(/\S/);
   traces[k-1]={price:product,quantity:{rows:[{start:pos,end:pos+rows[j].length}],tokens:[{start:at,end:at+d[1].length}],direct:true,value:n}};
   items[k-1].qty=n;items[k-1].groupedDetail=true;
   details.push(items[k-1].name+' · '+n+' × '+money(unit)+' = '+money(amount));
   items.splice(k,1);traces.splice(k,1);
  }
  const sum=items.reduce((v,it)=>v+it.price,0);
  if(!details.length||details.length>8||items.reduce((v,it)=>v+it.qty,0)>500||
    (sum!==p.sub&&sum+discounts!==p.sub)||sum+costs+p.tip+p.tax!==p.total)return null;
  const result={...p,items};
  Object.defineProperty(result,'sourceTrace',{value:{...trace,items:traces}});
  return {result,details};
 }
 applyReceipt=function(p){
  const active=scanCandidate||!!BillocateEvidence.get($('raw').value),bundle=BillocateEvidence.get($('raw').value);
  const offer=active&&bundle?quantityProposal(bundle.text,p):null;
  installReceipt(p,active,bundle,offer);
 };
 function installReceipt(p,active,bundle,offer,allowProduct=true){
  state=null;baseApply(p);
  if(active){
   state=makeState(p,bundle);
   if(bundle)state.scan6=JSON.stringify(baseDraft());
   if(state.verified){ocrReviewRequired=false;ocrQuantityReview=false;state.original=JSON.stringify(baseDraft());}
   if(offer)state.offer={...offer,snapshot:JSON.stringify(baseDraft())};
   if(allowProduct&&!offer&&bundle){const product=productProposal20(p,bundle,state.structuralRisk);if(product)state.productOffer20={...product,snapshot:JSON.stringify(baseDraft())};}
   invalidate();
   // Smart Review already reports what needs checking; the generic import notice
   // ("N lines... check quantities/prices") would stay yellow after everything is verified.
   const notice=$('parseStatus').children[0];if(notice&&/líneas de factura|receipt lines/.test(notice.textContent)){setMessage(notice,"");notice.hidden=true;}
  }
 };
 render=function(){
  // The localization registry otherwise retains detached review/parse/fee nodes until a language switch.
  for(const node of messageBindings.keys())if(!node.isConnected)messageBindings.delete(node);
  const payment=document.getElementById('paymentConfirmation');
  if(payment){payment.hidden=true;payment.replaceChildren();}
  if(!state){$('smartReview').hidden=true;$('smartReview').replaceChildren();return baseRender();}
  let desc;
  try{desc=refresh();}catch(e){
   $('reviewed').checked=false;baseRender();$('reviewed').disabled=true;
   $('smartReview').hidden=false;$('smartReview').replaceChildren(el('p',{class:'bad'},tr('No se pudo completar la revisión. Revisa los datos o vuelve a importar.','Review could not be completed. Check the data or import again.')));return;
  }
  const pending=pendingCount();
  if(pending)$('reviewed').checked=false;
  baseRender();
  if(pending||!items.length){
   const onlyTotal=pending===1&&state.fields.get('printedTotal')?.status==='pending'&&!mismatchNotice(null);
   $('reviewed').disabled=true;
   const paired=finalPair();
   if(onlyTotal||paired)$('checks').append(btn(paired?tr('Revisar factura y total','Review receipt and total'):tr('Confirmar total pagado','Confirm paid total'),()=>{
    document.querySelector?.('.step-button')?.click();$('paymentConfirmation')?.scrollIntoView?.({block:'center'});
   }));
   else{$('checks').append(el('p',{class:'bad'},tr('Completa la revisión inteligente antes de confirmar.','Complete Smart Review before confirming.')));
   if(!onlyTotal)$('checks').append(btn(tr('Ir a revisión inteligente','Go to Smart Review'),()=>{document.querySelector?.('.step-button')?.click();$('smartReview').scrollIntoView?.({block:'start'});}));
  }
  }
  show(desc);
 };
 draftSnapshot=function(){return {...baseDraft(),...(state?{smartReviewRequired:true,smartStructureRequired:state.structuralRisk}:{})};};
 validDraft=function(d){return baseValid(d)&&(d.smartReviewRequired===undefined||typeof d.smartReviewRequired==='boolean')&&(d.smartStructureRequired===undefined||typeof d.smartStructureRequired==='boolean');};
 $('restoreDraft').onclick=()=>{
  let required=false,structural=false;try{const d=JSON.parse(localStorage.getItem(DRAFT_KEY));required=d?.smartReviewRequired===true;structural=d?.smartStructureRequired===true;}catch{}
  const before=items;baseRestore();
  if(items!==before){state=required?makeState(null,null,true):null;if(state)state.structuralRisk=structural;scanCandidate=false;BillocateEvidence.clear();invalidate();}
 };
 BillocateEvidence.clear=function(){
  baseClear();
  if(state?.bundle){
   state.bundle=null;
   for(const f of state.fields.values()){f.spans=[];f.status='pending';f.editing=false;}
   invalidate();
  }
 };
 drawPhotos=function(){
  const bundle=BillocateEvidence.get($('raw').value);
  if(bundle&&bundle.photos.some(p=>!photos.some(photo=>photo.file===p.file)))BillocateEvidence.clear();
  const result=baseDrawPhotos();
  const cards=$('photoList').children;
  photos.forEach((p,i)=>{
   if(p.rotation%360!==0&&!p.crop){
    const img=cards[i]?.querySelector?.('img.photoThumb');
    if(img)drawCropThumbnail(p,img);
   }
  });
  return result;
 };
 // A manually loaded example is not a scanned receipt. Manual editing of scanned text remains reviewable.
 const example=$('example').onclick;$('example').onclick=()=>{clearScan();BillocateEvidence.clear();example();};
 // Products step: the user says how many units a line really has (e.g. "3 Tacos" is one dish).
 // The line amount never changes; the user's explicit choice counts as confirming the quantity.
 function setUnits(itemId,qty){
  const key=state?.itemGroups.get(itemId);if(!key)return false;
  const before=state.fields.get(key+'-price');
  groupQuantity(key,qty);invalidate();
  // Units only regroup the same line amount: keep the amount's review state.
  const pf=state.fields.get(key+'-price');if(before&&pf&&pf!==before&&before.status!=='pending'){pf.status=before.status;pf.spans=before.spans;pf.risk=before.risk;}
  const f=state.fields.get(key+'-qty');if(f){f.status='confirmed';f.editing=false;f.error='';}
  render();return true;
 }
 return {markScan,clearScan,pendingCount,setUnits,quantityProposal};
})();
