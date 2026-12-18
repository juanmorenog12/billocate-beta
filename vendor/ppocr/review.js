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
  const flagged=new Set(),lines=classify(bundle);
  if(lines)p.sourceTrace?.items.forEach(({price},i)=>{
   if(price?.value>0&&price.records?.some(rec=>rec.rows?.some(r=>{
    const x=lines.get(r.start);
    return x&&x.end===r.end&&x.label!=='ITEM'&&x.p>=.8&&rec.token?.start>=r.start&&rec.token.end<=r.end;
   })))flagged.add(i);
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
 function competingReading(p,bundle){
  if(!bundle?.altText||!balances(p,false))return false;
  let alt;try{alt=baseParse(bundle.altText);}catch{return false;}
  if(!balances(alt,false))return false;
  // A shift can leave the sequence of numbers unchanged but charge a different dish.
  const amounts=x=>JSON.stringify([x.items.map(i=>[normalize(i.name).replace(/\s+/g,' ').trim(),i.price]),x.tax,x.tip,x.fees.map(f=>[f.name,f.value]),x.total]);
  return amounts(p)!==amounts(alt);
 }
 // Adjacent quantity evidence can conflict even with high-confidence digits.
 // Keep the printed data and ask about only the uncertain product.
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
 function makeState(p,bundle,restored=false){
  const s={bundle,fields:new Map(),groups:new Map(),itemGroups:new Map(),feeKeys:new WeakMap(),feeTrace:new Map(),refTrace:new Map(),next:0,structure:null,restored,force:!!p?.reviewRequired,quantityWarning:false,structuralRisk:!!p?.structureReview};
  let offset=0;
  if(p){
   // Match parser warning payloads only to exact source rows. If any warning cannot
   // be localized unambiguously, retain the conservative whole-bill review.
   const warnings=p.notes.filter(n=>/^(?:Cantidad dudosa OCR|Cantidad ambigua|Precio unitario dudoso)(?:\s*:|$)/.test(n));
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
    s.groups.set(key,{doubt:localDoubt(bundle,p.sourceTrace?.items[i],row),blc:alerts.has(i),name:row.name,priceTrace:p.sourceTrace?.items[i]?.price,quantityTrace:p.sourceTrace?.items[i]?.quantity,quantityWarning:!!row.groupedDetail||affected.has(i),softWarning:!row.groupedDetail&&soft.has(i)&&!p.notes.some(n=>/^(?:Cantidad ambigua|Precio unitario dudoso)/.test(n)&&canonical(n.slice(n.indexOf(':')+1))===canonical((p.sourceTrace?.items[i]?.quantity?.rows||[]).map(x=>raw.slice(x.start,x.end)).join(' ')))});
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
  s.verified=!!(p&&s.reconciled&&!conflict&&verified(p,bundle));
  s.tiltSettled=s.verified||!!(!conflict&&p&&bundle?.associationRisk&&s.reconciled&&altSettles(p,bundle));
  if(s.verified)s.force=s.structuralRisk=false;
  if(conflict||!s.verified&&[...s.groups.values()].some(g=>g.doubt?.wrapped))s.force=s.structuralRisk=true;
  if(p&&bundle?.associationRisk&&!s.tiltSettled&&!associationCovered(p,bundle))s.force=s.structuralRisk=true;
  // Beta 1.14: a structural doubt is ONE whole-receipt check, not every field marked pending.
  if(s.force)s.structuralRisk=true;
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
  const nb=raw.indexOf('\n',last);if(nb>=0){const nl=lineAt(nb+1);if(!otherRows.some(r=>r.start<nl[1]&&r.end>nl[0]))spans.push(nl);}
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
   list.push({key:key+'-price',itemName:label,label:label+' · '+tr('Importe de la línea','Line amount'),value:price,kind:'money',wrapped:g.doubt?.wrapped,blc:g.blc,mandatory:g.blc||g.doubt?.wrapped,trace:g.priceTrace,sig:signature([identity,group.map(it=>it.price)]),set:v=>groupPrice(key,v)});
   // A "2 Name" prefix without "x" is flagged by the parser because it could belong to the name.
   // On a reconciled bill with the digit read clearly, it is accepted like any other quantity.
   const softOk=g.softWarning&&s.reconciled&&readableQuantity({...g,quantityWarning:false},qty,price)&&digitReadable(g);
   const plain=softOk||readableQuantity(g,qty,price);
   list.push({key:key+'-qty',itemName:label,label:label+' · '+tr('Cantidad','Quantity'),value:qty,kind:'quantity',trace:g.quantityTrace,plain,mandatory:g.doubt?.units||g.doubt?.wrapped||s.quantityWarning||g.quantityWarning&&!softOk||(qty>1&&price!==null&&price%qty!==0),sig:signature(identity),set:v=>groupQuantity(key,v)});
  }
  const sub=amount(()=>chargeSubtotal());
  for(const [id,label] of [['tax',tr('Impuestos','Tax')],['tip',tr('Propina','Tip')]]){
   const value=amount(()=>{if(chargeMode(id)==='percent'&&sub===null)throw Error('subtotal');return readCharge(id,sub??0);});
   list.push({key:id,label,value,kind:'money',trace:s.refTrace.get(id),unprintedZero:value===0&&!traceRanges(s.refTrace.get(id)).length,sig:signature(value),set:v=>{const n=cents(v);setChargeMode(id,'fixed');$(id).value=dec(n);setMessage(id+'Notice','');}});
  }
  const enabled=$('hasFees').value==='yes',activeFees=enabled?fees:[];
  for(const fee of activeFees){
   let key=s.feeKeys.get(fee);if(!key){key='f'+(++s.next);s.feeKeys.set(fee,key);}
   const value=amount(()=>{if(fee.type==='percent'&&sub===null)throw Error('subtotal');return fee.type==='percent'?percent(sub,cents(fee.value,true)):cents(fee.value,true);});
   list.push({key,label:fee.name||tr('Cargo o descuento','Charge or discount'),value,kind:'signed',trace:s.feeTrace.get(key),sig:signature([fee.name,value]),set:v=>{const n=cents(v,true);fee.value=dec(n);fee.type='fixed';fee.globalConfirmed=false;normalizeFeeDecision(fee,true);drawFees();}});
  }
  for(const [id,label] of [['printedSub',tr('Subtotal impreso','Printed subtotal')],['printedTotal',tr('Total pagado','Paid total')]]){
   const raw=$(id).value.trim(),value=raw?amount(()=>cents(raw)):null;
   list.push({key:id,label,value,kind:'money',mandatory:id==='printedTotal',trace:s.refTrace.get(id),sig:signature(raw),optional:id==='printedSub'&&!raw,set:v=>{const n=cents(v);$(id).value=dec(n);$('missingTotalsAck').checked=false;$('amountAmbiguityAck').checked=false;}});
  }
  const structural=signature([Array.from(members.keys()),enabled,activeFees.map(f=>s.feeKeys.get(f))]);
  if(s.structure===null)s.structure=structural;
  if(s.structuralRisk)list.push({key:'receipt-layout',label:tr('Revisa todos los productos y cargos','Review all items and charges'),value:0,kind:'structure',wholeReceipt:true,sig:signature([structural,items.map(it=>[it.id,it.name,it.price,it.qty]),activeFees.map(f=>[f.name,f.value,f.type]),...['tax','tip','printedSub','printedTotal'].map(id=>$(id).value),chargeMode('tax'),chargeMode('tip')])});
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
    field={sig:d.sig,spans:direct&&!risk?spans:d.kind==='quantity'||risk?rowEvidence(d.trace):[],risk,status:!state.restored&&!d.mandatory&&!risk&&(direct&&spans.every(x=>x.minConf>=THRESHOLD)||d.plain===true||d.unprintedZero===true&&!!state.bundle)&&d.value!==null?'clear':'pending',editing:false,draft:'',error:''};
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
 function pendingCount(){return [...(state?.fields.values()||[])].filter(f=>f.status==='pending').length;}
 function focusReview(key,editing=false){
  const box=$('smart-'+key),host=$('smartReview');
  if(key==='printedTotal'&&!editing&&box?.dataset.state==='confirmed'){
   box.querySelector('.review-decision')?.focus({preventScroll:true});return;
  }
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
 function reasonText(d,f,confirmKind){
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
 function decision(box,f){
  const editing=!!f.editing;
  if(editing)box.dataset.editing='true';
  const message=el('small',{class:'review-decision',tabindex:'-1'});
  message.append(el('span',{'aria-hidden':'true'},editing?'!':'✓'),
   editing?tr('Pendiente de corrección','Correction pending'):tr('Verificado por ti','Verified by you'));
  box.append(message);
 }
 function show(desc){
  const host=$('smartReview');host.replaceChildren();host.hidden=!state;if(!state)return;
  const stillVerified=state.verified&&state.bundle&&state.bundle===BillocateEvidence.get($('raw').value)&&
   state.original===JSON.stringify(baseDraft())&&reconciles();
  host.dataset.verified=String(!!stillVerified);
  // Alerts stay open; everything read without alerts goes in a list that is closed by default
  // and keeps its open/closed state across re-renders. Each product (amount + quantity) is ONE card
  // with one excerpt and one "Correct" for the whole product (Juan, Beta 1.16).
  const groupOf=k=>(String(k).match(/^(g\d+)-(?:price|qty)$/)||[])[1];
  const pendingFields=desc.filter(d=>state.fields.get(d.key).status==='pending'),pending=pendingFields.length;
  const pendGroups=new Set(pendingFields.map(d=>groupOf(d.key)).filter(Boolean));
  const alerts=pendingFields.filter(d=>d.key!=='printedTotal'&&!groupOf(d.key)).length+pendGroups.size;
  const groupCount=new Set(desc.map(d=>groupOf(d.key)).filter(Boolean)).size,okCount=desc.filter(d=>d.key!=='printedTotal'&&!groupOf(d.key)&&state.fields.get(d.key).status!=='pending').length+groupCount-pendGroups.size;
  const mismatch=mismatchNotice(null);
  const status=stillVerified&&!alerts&&!mismatch?tr('Factura verificada.','Receipt verified.'):alerts?tr(alerts+(alerts===1?' dato necesita':' datos necesitan')+' tu revisión.',alerts+(alerts===1?' item needs':' items need')+' your review.'):mismatch?tr('Los importes no cuadran todavía.','The amounts do not add up yet.'):pending?tr('Todos los productos se escanearon sin alertas. Solo confirma el total pagado.','All items were scanned with no alerts. Just confirm the paid total.'):tr('Todo verificado.','Everything verified.');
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
    card.append(el('strong',{class:'smart-item-name'},d.itemName||''));
    const grid=el('div',{class:'smart-item-values'});card.append(grid);
    let editing=false;
    for(const m of members){
     const f=state.fields.get(m.key),box=el('div',{class:'smart-field smart-sub',id:'smart-'+m.key,'data-state':f.status});
     box.append(el('span',{class:'smart-sub-label'},m.kind==='quantity'?tr('Cantidad','Quantity'):tr('Importe','Amount')),el('span',{class:'smart-value'},m.value===null?tr('No disponible','Unavailable'):m.kind==='quantity'?String(m.value):money(m.value)));
     const row=el('div',{class:'smart-actions'});
     if(f.editing){editing=true;decision(box,f);editRow(m,f,box,row);}
     else if(f.status==='pending'&&m.set)row.append(incorrectButton(m,f,m.kind==='quantity'?tr('Corregir cantidad','Fix quantity'):tr('Corregir importe','Fix amount')));
     else if(f.status==='confirmed')decision(box,f);
     else if(f.status==='clear')box.append(el('small',{},tr('Sin alertas','No alerts')));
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
     const yes=btn(flagged.length>1?tr('Correcto (importe y cantidad)','Correct (amount and quantity)'):tr('Correcto','Correct'),()=>{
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
   const val=d.kind==='structure'?'':d.value===null?tr('No disponible','Unavailable'):money(d.value);
   box.append(el('strong',{},d.label),el('span',{class:'smart-value'},val));
   if(f.editing||f.status==='confirmed')decision(box,f);
   if(f.status!=='confirmed'&&!(confirmKind&&f.editing))box.append(el('small',{},reasonText(d,f,confirmKind)));
   if(hasEvidence(d,f))previewButton(box,()=>fieldSpans(d,f));
   const row=el('div',{class:'smart-actions'});
   if(f.editing)editRow(d,f,box,row);
   else if(f.status==='pending'){
    const yes=btn(d.wholeReceipt?tr('Revisé toda la factura','I reviewed the entire receipt'):d.optional?tr('No figura en la factura','Not printed'):tr('Correcto','Correct'),()=>confirmed(d,f));yes.className='smart-yes';yes.disabled=d.value===null&&!d.optional||d.wholeReceipt&&!items.length;
    row.append(yes);
    if(d.set)row.append(incorrectButton(d,f));
   }else{
    row.append(btn(tr('Marcar para revisar','Mark for review'),()=>{f.status='pending';invalidate();if(confirmKind)$('smart-printedTotal')?.querySelector('.smart-yes')?.focus({preventScroll:true});}));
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
 function installReceipt(p,active,bundle,offer){
  state=null;baseApply(p);
  if(active){
   state=makeState(p,bundle);
   if(state.verified){ocrReviewRequired=false;ocrQuantityReview=false;state.original=JSON.stringify(baseDraft());}
   if(offer)state.offer={...offer,snapshot:JSON.stringify(baseDraft())};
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
   if(onlyTotal)$('checks').append(btn(tr('Confirmar total pagado','Confirm paid total'),()=>{
    document.querySelector?.('.step-button')?.click();$('paymentConfirmation')?.scrollIntoView?.({block:'center'});
   }));
   else{$('checks').append(el('p',{class:'bad'},tr('Completa la revisión inteligente antes de confirmar.','Complete Smart Review before confirming.')));
   $('checks').append(btn(tr('Ir a revisión inteligente','Go to Smart Review'),()=>{document.querySelector?.('.step-button')?.click();$('smartReview').scrollIntoView?.({block:'start'});}));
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
