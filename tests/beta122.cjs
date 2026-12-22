const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1'),name=url.pathname==='/'?'index.html':url.pathname.slice(1);
 const file=path.resolve(root,name);
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
 const types={'.html':'text/html','.js':'text/javascript','.png':'image/png','.webmanifest':'application/manifest+json'};
 res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
});
(async()=>{
 let b;
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  b=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
  const page=await b.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('dialog',d=>{errors.push(d.message());d.dismiss()});
  await page.goto(origin);
  const run=opts=>page.evaluate(({raw,altText=null,labels={},risk=true,low=-1,offline=false})=>{
    const file=new File(['test'],'test.jpg',{type:'image/jpeg'});
    photos=[{file,rotation:0,crop:null}];
    const map=Array.from(raw,(c,i)=>/\s/.test(c)?null:{photoIndex:0,x0:1,y0:1,x1:30,y1:10,conf:.99,minConf:i===low?.89:.99,risk});
    const bundle={text:raw,altText,map,associationRisk:risk,photos:[{file,width:300,height:400}]};
    BillocateEvidence.save(bundle);BillocateReview.markScan();$('raw').value=raw;
    const original=BillocateBLC.predict;
    try{
      BillocateBLC.predict=(_,rows)=>{
        if(offline)throw Error('unavailable');
        return rows.map((row,i)=>{
          const [label,p]=labels[i]||[/^Subtotal/i.test(row.text)?'SUBTOTAL':/^Tax/i.test(row.text)?'TAX':/^Tip/i.test(row.text)?'TIP':/total/i.test(row.text)?'TOTAL':'ITEM',.99];
          return {label,p};
        });
      };
      const p=parseReceipt(raw,null,true);applyReceipt(p);
      const h=$('smartReview'),pay=$('smart-printedTotal');
      return {p,trace:p.sourceTrace,verified:h.dataset.verified==='true',text:h.innerText,
       neutral:!h.contains(pay)&&pay.closest('#paymentConfirmation')!==null&&!pay.matches('.smart-field,.warn,.bad'),
       count:BillocateReview.pendingCount(),mismatch:$('smart-mismatch')?.innerText,layout:!!$('smart-receipt-layout')};
    }finally{BillocateBLC.predict=original}
  },opts);
  const raw='Tea 3.00\nSoup 5.00\nSubtotal 8.00\nTax 0.50\nTotal 8.50';
  for(const label of ['09:19PM Total','Nov18 Total','Nov18 09:19PM Tota1','09:19PM T0TAL','Tota1','T0TAL','11/18/2026 21:19 Total']){
    const r=await run({raw:raw.replace('Total',label),altText:'Tea 3.00\nSoup 5.00',labels:{4:['TOTAL',.57]}});
    assert.equal(r.p.total,850,label);assert(r.trace.total.direct,label);assert(r.neutral&&r.verified&&!r.layout&&r.count===1,label);
  }
  const amb=await run({raw,altText:raw.replace('Tea 3.00\nSoup 5.00','Tea 5.00\nSoup 3.00')});
  assert(!amb.verified&&amb.text.includes('inclinada')&&amb.neutral);
  const clean=await run({raw,altText:raw});
  assert(clean.verified&&clean.count===1);
  assert.match(clean.text,/Solo confirma el total pagado/);
  assert.equal(await page.locator('#checks').getByRole('button',{name:'Ir a revisión inteligente',exact:true,includeHidden:true}).count(),0);
  assert.equal(await page.locator('#checks').getByRole('button',{name:'Confirmar total pagado',exact:true,includeHidden:true}).count(),1);
  await page.locator('#smart-printedTotal .smart-yes').click();
  assert.equal(await page.evaluate(()=>BillocateReview.pendingCount()),0);
  assert(!(await run({raw,offline:true})).verified);
  const mismatch=await run({raw:raw.replace('8.50','8.51')});
  assert(!mismatch.verified&&mismatch.mismatch.includes('0.01'));
  const low=await run({raw,low:raw.indexOf('3.00')});
  assert(low.count>1&&low.neutral&&!low.layout);
  for(const [p,expected] of [[.799,true],[.8,false]]){
    const r=await run({raw,labels:{3:['TIP',p]}});
    assert.equal(r.verified,expected);
    assert.equal(r.p.tax,50);assert.equal(r.p.tip,0);assert.equal(r.p.total,850);
  }
  const unknown='Tea 3.00\nSoup 5.00\nSubtotal 8.00\nZxx 0.50\nZyy 1.00\nZzz 9.50';
  const labels={3:['TAX',.9],4:['TIP',.9],5:['TOTAL',.9]};
  const recovered=await run({raw:unknown,labels});
  assert.deepEqual([recovered.p.tax,recovered.p.tip,recovered.p.total],[50,100,950]);
  assert(recovered.trace.total.direct&&recovered.verified);
  const uncertain=await run({raw:unknown,labels:{...labels,3:['TAX',.899]}});
  assert(!uncertain.verified&&!uncertain.trace.total.direct&&uncertain.p.tax===0);
  const wrong=await run({raw:unknown.replace('9.50','9.51'),labels});
  assert(!wrong.verified&&wrong.p.tax===0&&wrong.p.tip===0);
  const sub=await run({raw:raw.replace('Subtotal 8.00','8.00'),labels:{2:['SUBTOTAL',.9]}});
  assert.equal(sub.p.sub,800);assert(sub.trace.sub.direct);
  assert.deepEqual(errors,[]);
  console.log('Beta 1.22 verified totals, OCR confidence, alternate assignments, exact mismatch, BLC thresholds and summary provenance passed');
 }finally{await b?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
