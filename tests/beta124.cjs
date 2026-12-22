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

  const run=async summary=>page.evaluate(summary=>{
    const raw='Tea 3.00\nSoup 5.00\nBread 2.00\nSubtotal 10.00\nTax 0.50\nTotal 10.50';
    const file=new File(['test'],'test.jpg',{type:'image/jpeg'});
    photos=[{file,rotation:0,crop:null}];
    const map=Array.from(raw,c=>/\s/.test(c)?null:{photoIndex:0,x0:1,y0:1,x1:30,y1:10,conf:.99,minConf:.99});
    const role8=['Tea','Soup','Bread'].map(text=>({text}));
    const path14=[['1 Tea',500],['1 Soup',300],['1 Bread',200]].map(([text,price],i)=>({text,price,start:i,end:i+1,proof16:true,...summary&&{retry17:true}}));
    if(summary)path14[0].retrySummary21={kind:'calibrated-column',sub:1000,tax:0,total:1000};
    const bundle={text:raw,map,role8,path14,associationRisk:true,photos:[{file,width:300,height:400}]};
    BillocateEvidence.save(bundle);BillocateReview.markScan();$('raw').value=raw;
    const p=parseReceipt(raw,null,true);p.reviewRequired=p.structureReview=true;applyReceipt(p);
    return items.map(x=>[x.name,x.price]);
  },summary);
  const offer=page.locator('#smart-product-proposal20');
  const before=await run(false);assert.equal(before[0][1],'3.00');
  assert.equal(await offer.count(),1);
  const apply=offer.getByRole('button',{name:'Usar esta lista de productos'});
  assert(await apply.isDisabled());
  await offer.locator('input[type=checkbox]').check();assert(await apply.isEnabled());
  const name=offer.locator('input[type=text]').first(),qty=offer.locator('input[type=number]').first();
  await name.fill('Black Tea');await qty.fill('2');
  assert(await apply.isDisabled());
  await offer.locator('input[type=checkbox]').check();
  await page.locator('#languageToggle').click();
  assert.equal(await name.inputValue(),'Black Tea');assert.equal(await qty.inputValue(),'2');
  assert(!(await offer.locator('input[type=checkbox]').isChecked()));
  await page.locator('#languageToggle').click();
  await qty.fill('1');await offer.locator('input[type=checkbox]').check();
  await apply.click();
  assert.equal(await page.evaluate(()=>items[0].name),'Black Tea');
  assert.equal(await page.evaluate(()=>items[0].price),'5.00');
  assert(await page.evaluate(()=>BillocateReview.pendingCount())>0);
  await page.reload();
  await run(true);assert.equal(await offer.count(),1);
  const both=offer.locator('input[type=checkbox]'),applySummary=offer.getByRole('button',{name:'Usar productos y resumen propuestos'});
  assert.equal(await both.count(),2);await both.nth(1).check();assert(await applySummary.isDisabled());
  await both.nth(0).check();assert(await applySummary.isEnabled());await applySummary.click();
  assert.equal(await page.locator('#printedTotal').inputValue(),'10.00');
  assert(await page.evaluate(()=>BillocateReview.pendingCount())>0);
  assert.equal(await page.locator('#smart-tax').getAttribute('data-state'),'pending');
  // Independent synthetic OCR maps, no private receipt data.
  const columns=async (raw,path=[])=>page.evaluate(({raw,path})=>{
    const file=new File(['test'],'test.jpg',{type:'image/jpeg'});
    photos=[{file,rotation:0,crop:null}];
    const map=Array.from(raw,c=>/\s/.test(c)?null:{photoIndex:0,x0:1,y0:1,x1:30,y1:10,conf:.99,minConf:.99});
    const path14=path.map(([text,price,proofName17=false],i)=>({text,price,start:i,end:i+1,proof16:true,proofName17}));
    BillocateEvidence.save({text:raw,map,path14,role8:path14.map(x=>({text:x.text})),photos:[{file,width:300,height:400}]});
    BillocateReview.markScan();$('raw').value=raw;
    const p=parseReceipt(raw,null,true);applyReceipt(p);
    return {tip:p.tip,tax:p.tax,fees:p.fees.map(f=>f.value),items:p.items.map(x=>[x.name,x.qty,x.price]),total:p.total,
      pending:[...document.querySelectorAll('[data-state="pending"]')].map(x=>x.id),blocked:$('reviewed').disabled};
  },{raw,path});
  const bill='Soup 10.00\nSubtotal 10.00\nTax 1.00\nTotal 11.00\nS. Service Charge 20%     2.00\nTotal 13.00';
  const charge=await columns(bill);
  assert.deepEqual(charge.fees,[200]);assert.equal(charge.total,1300);
  assert(charge.blocked&&charge.pending.includes('smart-receipt-layout')&&charge.pending.some(k=>/^smart-f\d+$/.test(k)));
  assert.deepEqual((await columns(bill.replace('20%','30%'))).fees,[]);
  assert.deepEqual((await columns(bill.replace('13.00','13.01'))).fees,[]);
  const taxes='Tea 10.00\nSubtotal 10.00\nAdd-On Tax Food   0.60\nAdd-On Tax Bev   0.20\nTax 0.10\nTotal 10.90';
  const tx=await columns(taxes);
  assert.equal(tx.tax,90);assert(tx.blocked&&tx.pending.includes('smart-tax'));
  assert.notEqual((await columns(taxes.replace('10.90','10.91'))).tax,90);
  const lines='Tea      2     6.00\nSoup     3     9.00\nSubtotal 15.00\nTax 1.00\nTotal 16.00';
  const products=await columns(lines,[['Tea',600],['Soup',900]]);
  assert.deepEqual(products.items,[['Tea',2,600],['Soup',3,900]]);
  assert(products.blocked&&products.pending.includes('smart-g1-qty')&&products.pending.includes('smart-g2-qty'));
  const tipped='Tea 10.00\nSubtotal 10.00\nTax 1.00\nORDER TOTAL: 11.00\n20% TIPS: 2.00\nTOTAL: 13.00';
  const paidTip=await columns(tipped);
  assert.equal(paidTip.tip,200);
  assert(paidTip.blocked&&paidTip.pending.includes('smart-tip'));
  assert.equal((await columns(tipped.replace('13.00','13.01'))).tip,0);
  const unit='1 Tea 6.00\n2 @ $3.00/12 oz\nSubtotal 6.00\nTax 1.00\nTotal 7.00';
  const units=await columns(unit,[['1 Tea',600]]);
  assert.deepEqual(units.items,[['Tea',2,600]]);
  assert(units.blocked&&units.pending.includes('smart-g1-qty'));
  const wrap=t=>columns('Green 6.00\n'+t+'\nSubtotal 6.00\nTax 1.00\nTotal 7.00',[['Green '+t,600,true]]);
  assert.deepEqual((await wrap('Tea')).items,[['Green Tea',1,600]]);
  assert.deepEqual((await wrap('Plain')).items,[['Green',1,600]]);
  assert.deepEqual(errors,[]);
  console.log('Beta 1.24 draft and zero-tax regression checks passed');
 }finally{await b?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
