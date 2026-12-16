// Experimental adapter. Runs only on the development branch. Existing financial engine is untouched.
(function(){
 'use strict';
 const legacyScan=$('scan').onclick;
 const en=()=>document.documentElement.lang==='en';
 const msg=(es,eng)=>setMessage('scanStatus',en()?eng:es);
 let id=0;
 for(const id of ['raw','photo','camera'])$(id).addEventListener?.(id==='raw'?'input':'change',()=>BillocateEvidence.clear());
 for(const id of ['restoreRaw','example','clearPhotos','restoreDraft'])$(id).addEventListener?.('click',()=>BillocateEvidence.clear());
 if(typeof window!=='undefined')window.addEventListener('pagehide',()=>BillocateEvidence.clear());
 function rpc(worker,run,type,data={},transfer=[],onProgress=()=>{}){
  const req=++id,signal=run.controller.signal;
  return new Promise((resolve,reject)=>{
   const clean=()=>{worker.removeEventListener('message',receive);worker.removeEventListener('error',fail);worker.removeEventListener('messageerror',fail);signal.removeEventListener('abort',abort);};
   const finish=(fn,value)=>{clean();fn(value);};
   const receive=e=>{if(e.data?.id!==req)return;const m=e.data;if(m.kind==='progress'){onProgress(m.fraction);return;}if(m.kind==='result')finish(resolve,m.value);else if(m.kind==='error')finish(reject,Error(m.message));};
   const fail=()=>finish(reject,Error('PP-OCR worker unavailable'));
   const abort=()=>finish(reject,Error('Scan cancelled'));
   if(signal.aborted){abort();return;}
   worker.addEventListener('message',receive);worker.addEventListener('error',fail);worker.addEventListener('messageerror',fail);signal.addEventListener('abort',abort,{once:true});
   try{worker.postMessage({id:req,type,...data},transfer);}catch(e){finish(reject,e);}
  });
 }
 function start(){
  const run={controller:new AbortController(),worker:null,nativeWorker:null,workerURL:null,cancelled:false};
  activeScan=run;busy=true;drawPhotos();$('progress').hidden=false;$('progress').value=0;
  return run;
 }
 function workerFor(run){const w=new Worker(new URL('vendor/ppocr/worker.js?v=beta1.19',document.baseURI));run.nativeWorker=w;return w;}
 function finish(run){stopOCR(run);if(activeScan===run)activeScan=null;busy=false;drawPhotos();$('progress').hidden=true;$('ocrDownloadProgress').hidden=true;}
 // A legacy controller may answer the Tesseract version query while lacking the advanced app shell.
 function currentDualOfflineWorker(){
  const worker=navigator.serviceWorker?.controller;
  if(!worker||typeof MessageChannel==='undefined')return Promise.resolve(false);
  return new Promise(resolve=>{
   const channel=new MessageChannel();let timer;
   const finish=ok=>{clearTimeout(timer);channel.port1.close();resolve(ok);};
   timer=setTimeout(()=>finish(false),1500);
   channel.port1.onmessage=e=>finish(e.data==='billocate-offline-v0.20-beta1');
   try{worker.postMessage({type:'BILLOCATE_OFFLINE_VERSION'},[channel.port2]);}catch{finish(false);}
  });
 }
 $('prepareOCR').onclick=async()=>{
  if(busy||cropSession||!consentOCR())return;
  const run=start(),signal=run.controller.signal;
  let advanced=false,backup=false,controlled=false,advancedError=false,backupError=false;
  try{
   msg('Preparando escaneo avanzado (1/2)…','Preparing advanced scanning (1/2)…');
   try{
    const w=workerFor(run);
    const result=await waitOCR(rpc(w,run,'prepare',{},[],p=>{$('progress').value=p;}),signal,300000);
    advanced=result.cached===true;
   }catch(e){advancedError=true;}
   finally{if(run.nativeWorker){run.nativeWorker.terminate();run.nativeWorker=null;}}
   verifyOCRAbort(signal);
   msg('Preparando motor de respaldo (2/2)…','Preparing backup engine (2/2)…');
   try{
    await downloadOCRAssets(run);verifyOCRAbort(signal);
    backup=run.cached===true;
   }catch(e){backupError=true;}
   verifyOCRAbort(signal);
   controlled=await currentDualOfflineWorker();verifyOCRAbort(signal);
   if(advanced&&backup&&controlled)msg('Escaneo sin conexión preparado: motor avanzado y respaldo. El navegador puede borrar la caché.','Offline scanning ready: advanced and backup engines. Your browser may clear the cache.');
   else if(!controlled&&(advanced||backup))msg('Recursos guardados. Abre la app de nuevo con internet antes de escanear sin conexión.','Resources saved. Reopen the app online before scanning offline.');
   else if(advanced)msg('Escaneo avanzado guardado, pero el respaldo sin conexión no está disponible. Reintenta la preparación.','Advanced scanning saved, but offline backup is unavailable. Retry preparation.');
   else if(backup)msg('Solo el motor de respaldo está preparado sin conexión. Reintenta para activar el escaneo avanzado.','Only the backup engine is ready offline. Retry to enable advanced scanning.');
   else msg('No se pudo preparar el escaneo sin conexión. Reintenta con internet.','Could not prepare offline scanning. Retry online.');
   if(advancedError||backupError)appendMessage('scanStatus',en()?' A download or integrity check failed.':' Falló una descarga o una comprobación de integridad.');
  }catch(e){
   if(run.cancelled||signal.aborted)msg('Preparación cancelada. No se modificó la cuenta.','Preparation cancelled. The bill was not changed.');
   else msg('No se pudo preparar el escaneo sin conexión.','Could not prepare offline scanning.');
  }finally{finish(run);}
 };
 $('scan').onclick=async()=>{
  if(!photos.length||busy||cropSession||!consentOCR())return;
  BillocateEvidence.clear();
  const batch=photos.slice(),run=start(),signal=run.controller.signal,completed=[];
  let fallback=false,integrityFailure=false,autoImport=false,deadline=Date.now()+OCR_LIMITS.batch;
  const stage=(promise,ms,dispose)=>waitOCR(promise,signal,Math.max(1,Math.min(ms,deadline-Date.now())),dispose);
  $('mergeAudit').hidden=true;window.billocateMergeNotice=null;
  try{
   msg('Preparando escaneo avanzado…','Preparing advanced scanning…');
   const w=workerFor(run);
   await stage(rpc(w,run,'init',{},[],p=>{$('progress').value=p*.15;}),300000);
   for(let i=0;i<batch.length;i++){
    msg('Procesando foto '+(i+1)+' de '+batch.length+'…','Scanning photo '+(i+1)+' of '+batch.length+'…');
    const prepared=await stage(BillocateEvidence.preparePhoto(batch[i].file,batch[i].rotation,batch[i].crop),OCR_LIMITS.prepare,p=>{p.canvas.width=p.canvas.height=1;});
    const {canvas,g}=prepared;
    try{
     const {width,height}=canvas,pixels=canvas.getContext('2d').getImageData(0,0,width,height).data.buffer;
     const result=await stage(rpc(w,run,'scan',{width,height,pixels},[pixels]),OCR_LIMITS.recognize);
     if(typeof result.text!=='string'||!Array.isArray(result.map)||result.map.length!==result.text.length)throw Error('Invalid OCR evidence');
     completed.push({...result,g,file:batch[i].file});$('progress').value=.15+.85*(i+1)/batch.length;
    }finally{canvas.width=canvas.height=1;}
   }
   verifyOCRAbort(signal);
   const texts=completed.map(x=>x.text),joined=mergeReceiptPages(texts);mergeOriginal=joined.original;
   BillocateEvidence.save(BillocateEvidence.merge(completed,joined.text,orderReceiptPages(texts).pages));
   $('raw').value=joined.text;$('rawDetails').open=true;BillocateReview.markScan();
   $('mergeNotes').replaceChildren();
   if(batch.length>1){
    // Merge notes are shown inside Smart Review when they matter.
   window.billocateMergeNotice={text:joined.text,warnings:joined.warnings,removed:joined.removed};
    $('mergeNotes').append(localMessageNode('p',{},'Revisa que las partes estén en orden y no falten ni se repitan productos. Las coincidencias exactas de 2 o más líneas distintas en los bordes se unen provisionalmente.'));
    joined.warnings.forEach(w=>$('mergeNotes').append(localMessageNode('p',{class:'warn'},w)));
    joined.removed.forEach(r=>{const d=el('details');d.append(localMessageNode('summary',{},'Foto '+r.page+': '+r.lines.length+' línea(s) coincidentes omitidas'));r.lines.forEach(l=>d.append(el('div',{},l)));$('mergeNotes').append(d);});
   }
   // Evidence is tied to the exact merged text and decoded original photos, in memory only.
   // Smart Review uses the exact merged text on explicit import.
   // Requiring explicit import avoids silently replacing an existing bill during this alpha.
   if(completed.some(x=>!x.text.trim()))msg('Al menos una foto no produjo texto. Corrige o vuelve a escanear antes de importar.','At least one photo produced no text. Correct it or scan again before importing.');
   else{msg('Escaneo completado. Revisa los datos marcados. Si corriges el texto, pulsa Interpretar texto.','Scan complete. Review the flagged fields. If you edit the text, select Parse text.');autoImport=true;}
  }catch(e){
   BillocateEvidence.clear();
   if(run.cancelled||signal.aborted)msg('Escaneo cancelado. No se modificó la cuenta.','Scan cancelled. The bill was not changed.');
   else{fallback=true;integrityFailure=String(e.message).includes('asset integrity');}
  }finally{finish(run);}
  // Like the backup engine, a complete scan is interpreted at once; edits can be re-parsed.
  if(autoImport&&$('raw').value.trim())importText();
  // Backup is used only on a technical error, never because recognized totals fail to reconcile.
  if(fallback){BillocateReview.markScan();await legacyScan();appendMessage('scanStatus',integrityFailure?(en()?' Advanced asset integrity failed; backup engine selected.':' Falló la integridad del motor avanzado; se seleccionó el motor de respaldo.'):(en()?' Advanced scanning unavailable; backup engine selected.':' Escaneo avanzado no disponible; se seleccionó el motor de respaldo.'));}
 };
})();
