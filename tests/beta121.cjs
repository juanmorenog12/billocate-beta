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
  const page=await b.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()});
  page.on('request',r=>{if(!r.url().startsWith(origin+'/')&&!r.url().startsWith('blob:'))errors.push(r.url())});
  await page.goto(origin);
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await page.context().setOffline(true);
  await page.reload();
  if(process.env.CAPTURE_UI){
    await page.locator('#languageToggle').click();
    await page.screenshot({path:path.join(root,'screenshots/import.png')});
    await page.locator('#languageToggle').click();
  }
  const receipt='Tea $6.00\n2 @ 3.00\nSubtotal $6.00\nTax $0.42\nTotal $6.42';
  const scan=async raw=>{await page.reload();return page.evaluate(raw=>{
    const map=Array.from(raw,(c,i)=>/\s/.test(c)?null:{photoIndex:0,x0:10,y0:i,x1:200,y1:i+1,conf:.99,minConf:.99});
    const file=new File(['test'],'test.png',{type:'image/png'}); photos=[{file,rotation:0,crop:null}]; BillocateEvidence.save({text:raw,map,photos:[{file,width:300,height:400}]});
    BillocateReview.markScan();$('raw').value=raw;importText();
  },raw);};
  assert.equal(await page.evaluate(()=>BillocateWeights.version),'BLC-0.2');
  const group=page.locator('#smart-grouping button').first();
  const snapshot=()=>page.evaluate(()=>items.map(i=>[i.name,i.price]));
  await scan(receipt);
  const before=await snapshot();
  await page.locator('#smart-grouping button').last().click({timeout:3000});
  assert.deepEqual(await snapshot(),before);
  await scan(receipt);
  await group.click({timeout:3000});
  assert.deepEqual((await snapshot()).map(x=>x[1]),['3.00','3.00']);
  assert.equal(await page.locator('#smart-receipt-layout').count(),0);
  assert.equal(await page.evaluate(()=>BillocateReview.pendingCount()),2);
  await page.locator('#smart-item-g1 .smart-yes').click({timeout:3000});
  await page.locator('#smart-printedTotal .smart-yes').click({timeout:3000});
  assert.equal(await page.evaluate(()=>BillocateReview.pendingCount()),0);
  await scan(receipt.replace('Subtotal $6','Tea $6.00\n2 @ 3.00\nSubtotal $12').replace('6.42','12.42'));
  await group.click({timeout:3000});
  assert.equal((await snapshot()).length,4);
  await scan(receipt.replace('6.42','6.43'));
  assert.equal(await group.count(),0);
  await scan(receipt.replace('@','x'));
  await page.evaluate(()=>{items[0].price='7.00';render()});
  assert.equal(await group.count(),0);
  assert.equal((await snapshot())[0][1],'7.00');
  await scan(receipt);
  assert.match(await page.locator('#smart-item-g2').innerText(),/BLC/);
  await page.locator('#languageToggle').click();
  assert.equal(await group.innerText(),'Group');
  assert.match(await page.locator('#smart-item-g2').innerText(),/BLC flagged/);
  await group.click();
  if(process.env.CAPTURE_UI){
   const first=await page.locator('#smartReview').boundingBox(),last=await page.locator('#paymentConfirmation').boundingBox();
   const top=await page.evaluate(()=>scrollY);
   await page.screenshot({path:path.join(root,'screenshots/review.png'),fullPage:true,clip:{x:first.x,y:first.y+top,width:first.width,height:last.y+last.height-first.y}});
  }
  await page.locator('.footer-privacy > summary').click();
  await page.getByText('Privacy settings',{exact:true}).click();
  await page.getByText('Manage draft',{exact:true}).click();
  assert.ok(await page.locator('#draftOptIn').isVisible());
  assert.equal(await page.locator('#draftOptIn').isChecked(),false);
  assert.equal(await page.evaluate(()=>localStorage.getItem(DRAFT_KEY)),null);
  assert.deepEqual(errors,[]);
  console.log('Browser flow passed with offline BLC');
 }finally{await b?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
