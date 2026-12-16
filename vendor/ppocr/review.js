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
 function makeState(p,bundle,restored=false){
  const s={bundle,fields:new Map(),groups:new Map(),itemGroups:new Map(),feeKeys:new WeakMap(),feeTrace:new Map(),refTrace:new Map(),next:0,structure:null,restored,force:!!p?.reviewRequired,quantityWarning:false,structuralRisk:!!p?.structureReview};
  let offset=0;
  if(p){
   // Match parser warning payloads only to exact source rows. If any warning cannot
   // be localized unambiguously, retain the conservative whole-bill review.
   const warnings=p.notes.filter(n=>/^(?:Cantidad dudosa OCR|Cantidad ambigua|Precio unitario dudoso)(?:\s*:|$)/.test(n));
   const affected=new Set(),raw=$('raw').value;
   const canonical=x=>x.trim().replace(/\s+/g,' ');
   for(const warning of warnings){
    const payload=canonical(warning.slice(warning.indexOf(':')+1)),matches=[];
    p.items.forEach((row,i)=>{
     const rows=p.sourceTrace?.items[i]?.quantity?.rows||[];
     if(rows.length&&payload===canonical(rows.map(x=>raw.slice(x.start,x.end)).join(' ')))matches.push(i);
    });
    if(matches.length===1)affected.add(matches[0]);else s.quantityWarning=true;
   }
   p.items.forEach((row,i)=>{
    const key='g'+(++s.next),members=items.slice(offset,offset+row.qty);offset+=row.qty;
    s.groups.set(key,{name:row.name,priceTrace:p.sourceTrace?.items[i]?.price,quantityTrace:p.sourceTrace?.items[i]?.quantity,quantityWarning:affected.has(i)});
    members.forEach(it=>s.itemGroups.set(it.id,key));
   });
   fees.forEach((fee,i)=>{const key='f'+(++s.next);s.feeKeys.set(fee,key);s.feeTrace.set(key,p.sourceTrace?.fees[i]);});
   for(const [id,k] of [['tax','tax'],['tip','tip'],['printedSub','sub'],['printedTotal','total']])s.refTrace.set(id,p.sourceTrace?.[k]);
  }
  // S-01: only rows with an ambiguous name-amount pairing need review, if every flagged row
  // with an amount is traced to an imported field. Otherwise the whole receipt is reviewed.
  // A flagged name without an amount cannot hide a wrong value: its amount is either on a
  // flagged traced row (pending) or missing, which the sum/total reconciliation reports.
  if(p&&bundle?.associationRisk&&!associationCovered(p,bundle))s.force=s.structuralRisk=true;
  if(p){try{const c=compute(),sub=$('printedSub').value.trim(),total=$('printedTotal').value.trim();if(!total||c.total!==cents(total)||sub&&c.sub!==cents(sub)&&!matchesNetDiscountSubtotal(c,cents(sub),total))s.force=true;}catch{s.force=true;}}
  return s;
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
 // A single unit needs no separate confirmation only when its reliable amount is the only
 // number on its rows and no neighbouring line carries a quantity or unit price.
 // Development: all 5 wrong single-unit readings out of 196 failed one of these checks.
 function plainSingleUnit(g,group){
  const raw=state?.bundle?.text,price=g?.priceTrace,rows=g?.quantityTrace?.rows||[];
  if(!raw||state.force||state.restored||state.quantityWarning||group.length!==1||!rows.length)return false;
  if(!price?.direct||price.records?.length!==1||!price.records[0].token)return false;
  const spans=evidence(price);
  if(!spans.length||spans.some(x=>x.risk||x.minConf<THRESHOLD)||price.value!==amount(()=>cents(group[0].price)))return false;
  const tok=price.records[0].token;
  for(const r of rows){
   let t=raw.slice(r.start,r.end);
   if(tok.start>=r.start&&tok.end<=r.end)t=t.slice(0,tok.start-r.start)+' '+t.slice(tok.end-r.start);
   if(/\d/.test(t))return false;
  }
  const lineAt=pos=>{const a=raw.lastIndexOf('\n',pos-1)+1,b=raw.indexOf('\n',pos);return raw.slice(a,b<0?raw.length:b);};
  const first=rows[0].start,last=rows[rows.length-1].end;
  const before=first>0?lineAt(first-1):'',after=raw.indexOf('\n',last)>=0?lineAt(raw.indexOf('\n',last)+1):'';
  if(/^\s*[\d.,]+\s*$/.test(before)||/^\s*[\d.,]+\s*$/.test(after))return false;
  if(/@|c\s*\/\s*u|\b(?:each|ea|cada|unit|unidad(?:es)?|qty|cant)\b|[x×]\s*\d|\d\s*[x×]|\/\s*(?:lb|kg|oz|g)\b/i.test(after))return false;
  return true;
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
   list.push({key:key+'-price',itemName:label,label:label+' · '+tr('Importe de la línea','Line amount'),value:price,kind:'money',trace:g.priceTrace,sig:signature([identity,group.map(it=>it.price)]),set:v=>groupPrice(key,v)});
   const plain=qty===1&&plainSingleUnit(g,group);
   list.push({key:key+'-qty',itemName:label,label:label+' · '+tr('Cantidad','Quantity'),value:qty,kind:'quantity',trace:g.quantityTrace,plain,mandatory:s.quantityWarning||g.quantityWarning||qty===1&&!plain||qty>=5||(qty>1&&price!==null&&price%qty!==0),sig:signature(identity),set:v=>groupQuantity(key,v)});
  }
  const sub=amount(()=>chargeSubtotal());
  for(const [id,label] of [['tax',tr('Impuestos','Tax')],['tip',tr('Propina','Tip')]]){
   const value=amount(()=>{if(chargeMode(id)==='percent'&&sub===null)throw Error('subtotal');return readCharge(id,sub??0);});
   list.push({key:id,label,value,kind:'money',trace:s.refTrace.get(id),sig:signature([chargeMode(id),$(id).value,value]),set:v=>{const n=cents(v);setChargeMode(id,'fixed');$(id).value=dec(n);setMessage(id+'Notice','');}});
  }
  const enabled=$('hasFees').value==='yes',activeFees=enabled?fees:[];
  for(const fee of activeFees){
   let key=s.feeKeys.get(fee);if(!key){key='f'+(++s.next);s.feeKeys.set(fee,key);}
   const value=amount(()=>{if(fee.type==='percent'&&sub===null)throw Error('subtotal');return fee.type==='percent'?percent(sub,cents(fee.value,true)):cents(fee.value,true);});
   list.push({key,label:fee.name||tr('Cargo o descuento','Charge or discount'),value,kind:'signed',trace:s.feeTrace.get(key),sig:signature([fee.name,fee.type,fee.value,value]),set:v=>{const n=cents(v,true);fee.value=dec(n);fee.type='fixed';fee.globalConfirmed=false;normalizeFeeDecision(fee,true);drawFees();}});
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
    const risk=riskIn(state.bundle,traceRanges(d.trace));
    field={sig:d.sig,spans:direct&&!risk?spans:d.kind==='quantity'||risk?rowEvidence(d.trace):[],risk,status:!state.force&&!state.restored&&!d.mandatory&&!risk&&(direct&&spans.every(x=>x.minConf>=THRESHOLD)||d.plain===true)&&d.value!==null?'clear':'pending',editing:false,draft:'',error:''};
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
  const target=editing?box?.querySelector?.('input'):host.querySelector?.('[data-state="pending"] button:not(:disabled)');
  (target||host.querySelector?.('h3'))?.focus?.();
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
 function show(desc){
  const host=$('smartReview');host.replaceChildren();host.hidden=!state;if(!state)return;
  const pending=pendingCount();
  host.append(el('h3',{tabindex:'-1'},tr('Revisión inteligente','Smart Review')),el('p',{class:pending?'warn':'good',role:'status','aria-live':'polite','aria-atomic':'true'},pending?tr(pending+' datos pendientes de verificar.',pending+' fields need review.'):tr('No quedan alertas individuales. Comprueba la conciliación y el recibo original.','No individual alerts remain. Check reconciliation and the original receipt.')));
  mergeNotice(host);omittedNotice(host);
  host.append(el('p',{class:'hint'},tr('El verde indica confirmación del usuario. Una lectura sin alertas no garantiza exactitud.','Green means user confirmation. An unflagged reading is not proof of accuracy.')));
  // Keep clear fields accessible without making the main review unnecessarily long.
  const clear=el('details',{class:'smart-clear'});clear.append(el('summary',{},tr('Ver datos sin alertas','View unflagged fields')));
  for(const d of desc){
   const f=state.fields.get(d.key),box=el('div',{class:'smart-field',id:'smart-'+d.key,'data-state':f.status});
   const val=d.kind==='structure'?'':d.value===null?tr('No disponible','Unavailable'):d.kind==='quantity'?String(d.value):money(d.value);
   box.append(el('strong',{},d.label),el('span',{class:'smart-value'},val));
   box.append(el('small',{},f.status==='confirmed'?tr('Verificado por ti','Verified by you'):f.status==='clear'?tr('Sin alertas de lectura','No reading alerts'):d.wholeReceipt?tr('Puede haber productos omitidos, importes desplazados o cargos mal clasificados. Compara la lista completa con la foto y corrígela antes de confirmar.','Items may be missing, prices shifted or charges misclassified. Compare the entire list with the photo and correct it before confirming.'):f.risk?tr('La fila puede estar inclinada: comprueba en la foto que este dato pertenece a este producto o concepto.','The row may be tilted: check on the photo that this value belongs to this item or charge.'):d.mandatory&&d.kind==='quantity'?tr('Cantidad que requiere verificación independiente. Comprueba el recibo original aunque los totales coincidan.','Quantity needs independent verification. Check the original receipt even when totals match.'):tr('Comprueba este dato en la factura original.','Check this field against the original receipt.')));
   if(f.spans.length&&state.bundle&&f.status==='pending'){
    // Decode only on demand, not every render, and keep image fragments in memory.
    const preview=btn(tr('Ver fragmento de la factura','View receipt excerpt'),()=>{preview.disabled=true;const rows=d.kind==='quantity'?[]:rowEvidence(d.trace),base=rows.length?rows:f.spans;cropPreview([...base,...wrappedName(d)],previewHost,state.bundle);});
    const previewHost=el('div',{class:'smart-previews'});box.append(preview,previewHost);
   }
   if(f.spans.some(s=>s.wholeRow))box.append(el('small',{},tr('Se muestra la línea completa: no se identificó un número de unidades separado.','Full line shown: no separate quantity token was identified.')));
   const row=el('div',{class:'smart-actions'});
   if(f.editing){
    const inp=input(f.draft,tr('Valor correcto','Correct value'),d.kind==='quantity'?'numeric':'decimal');
    inp.oninput=()=>{f.draft=inp.value;};row.append(inp,btn(tr('Confirmar cambio','Confirm change'),()=>correction(d,f)),btn(tr('Cancelar','Cancel'),()=>{f.editing=false;f.error='';render();}));
    if(f.error)box.append(el('p',{class:'bad'},f.error));
   }else if(f.status==='pending'){
    const yes=btn(d.wholeReceipt?tr('Revisé toda la factura','I reviewed the entire receipt'):d.optional?tr('No figura en la factura','Not printed'):tr('Correcto','Correct'),()=>confirmed(d,f));yes.className='smart-yes';yes.disabled=d.value===null&&!d.optional||d.wholeReceipt&&!items.length;
    row.append(yes);
    if(d.key.endsWith('-price')&&d.value!==null){
     const q=desc.find(x=>x.key===d.key.replace(/-price$/,'-qty')),qf=q&&state.fields.get(q.key);
     if(qf?.status==='pending'&&q.value!==null&&!qf.editing){
      row.append(btn(tr('Confirmar importe y '+q.value+' unidad(es)','Confirm amount and '+q.value+' unit(s)'),()=>{
       if(state?.fields.get(d.key)!==f||state?.fields.get(q.key)!==qf||f.status!=='pending'||qf.status!=='pending')return;
       f.status=qf.status='confirmed';f.error=qf.error='';f.editing=qf.editing=false;invalidate();focusReview(d.key);
      }));
     }
    }
    if(d.set){const no=btn(tr('Incorrecto','Incorrect'),()=>{f.editing=true;f.draft=d.value===null?'':d.kind==='quantity'?String(d.value):dec(d.value);render();focusReview(d.key,true);});no.className='smart-no';row.append(no);}
   }else{
    row.append(btn(f.status==='clear'?tr('Verificar','Verify'):tr('Revisar de nuevo','Review again'),()=>{f.status='pending';invalidate();}));
   }
   box.append(row);(f.status==='clear'?clear:host).append(box);
  }
  if(desc.some(d=>state.fields.get(d.key).status==='clear'))host.append(clear);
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
  const p=baseParse(text,forced,withTrace||scanned);
  if(!scanned||p.formatChoices||!p.items.length)return p;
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
 applyReceipt=function(p){
  const active=scanCandidate||!!BillocateEvidence.get($('raw').value),bundle=BillocateEvidence.get($('raw').value);
  state=null;baseApply(p);
  if(active){
   state=makeState(p,bundle);invalidate();
   // Never disclose a detected unit count while any independent quantity check is pending.
   if([...state.fields].some(([key,value])=>key.endsWith('-qty')&&value.status==='pending')){
    const notice=$('parseStatus').children[0];if(notice)setMessage(notice,p.items.length+' líneas de factura. Verifica las cantidades en el recibo original.');
   }
  }
 };
 render=function(){
  // The localization registry otherwise retains detached review/parse/fee nodes until a language switch.
  for(const node of messageBindings.keys())if(!node.isConnected)messageBindings.delete(node);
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
   $('reviewed').disabled=true;$('checks').append(el('p',{class:'bad'},tr('Completa la revisión inteligente antes de confirmar.','Complete Smart Review before confirming.')));
   $('checks').append(btn(tr('Ir a revisión inteligente','Go to Smart Review'),()=>{document.querySelector?.('.step-button')?.click();$('smartReview').scrollIntoView?.({block:'start'});}));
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
 return {markScan,clearScan,pendingCount};
})();
