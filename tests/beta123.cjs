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
  page.setDefaultTimeout(3500);
  const pay=page.locator('#smart-printedTotal');
  const style=()=>pay.evaluate(el=>{
    const css=getComputedStyle(el);
    return [css.borderColor,css.backgroundColor,css.transitionDuration];
  });
  const click=selector=>pay.locator(selector).click();
  for(const en of [false,true]){
    if(en)await page.locator('#languageToggle').click();
    for(const light of [false,true]){
      await page.evaluate(light=>{themeChoice=light?'light':'dark';applyTheme()},light);
      await page.emulateMedia({reducedMotion:light?'reduce':'no-preference'});
      assert((await run({raw})).neutral);
      const neutral=await style();
      assert.equal(neutral[2].split(',')[0],light?'0s':'0.2s');
      await click('.smart-yes');
      await pay.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
      const done=await style();
      assert.notEqual(done[0],neutral[0]);assert.notEqual(done[1],neutral[1]);
      assert.equal(await pay.getAttribute('data-state'),'confirmed');
      assert((await pay.innerText()).includes(en?'Verified by you':'Verificado por ti'));
      assert(await pay.locator('.review-decision').evaluate(el=>document.activeElement===el));
      if(process.env.CAPTURE_UI)await pay.screenshot({path:'../confirmed-'+en+'-'+light+'.png'});
      await click('.smart-actions button');
      assert.equal(await pay.getAttribute('data-state'),'pending');
      assert.deepEqual(await style(),neutral);
      await click('.smart-no');
      assert.equal(await pay.getAttribute('data-editing'),'true');
      assert((await pay.innerText()).includes(en?'Correction pending':'Pendiente de corrección'));
      await pay.locator('.smart-actions button').last().click();
      assert.deepEqual(await style(),neutral);
      await click('.smart-yes');
      await page.evaluate(()=>{$('printedTotal').value='8.51';$('printedTotal').dispatchEvent(new Event('input',{bubbles:true}))});
      assert.equal(await pay.getAttribute('data-state'),'pending');
      assert.equal(await pay.locator('.review-decision').count(),0);
      await run({raw,low:raw.indexOf('3.00')});
      const item=page.locator('#smart-item-g1');
      await item.locator('.smart-yes').click();
      assert.equal(await item.locator('#smart-g1-price').getAttribute('data-state'),'confirmed');
      assert.equal(await item.locator('#smart-g1-price .review-decision').count(),1);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  }
  assert.deepEqual(errors,[]);
  console.log('Confirmation, editing, reset, product, ES/EN, dark/light and reduced motion passed');
 }finally{await b?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
