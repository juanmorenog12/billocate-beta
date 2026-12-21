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
  const page=await b.newPage({viewport:{width:390,height:844},serviceWorkers:'allow'});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('dialog',d=>{errors.push(d.message());d.dismiss()});
  await page.goto(origin);


  assert.match(await page.locator('.brandbar .tag').first().innerText(),/1\.25 RC/);
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const ready=await page.evaluate(async()=>{
    const w=new Worker('vendor/ppocr/worker.js?v=beta1.25-rc');
    try{return await new Promise((resolve,reject)=>{
      w.onerror=e=>reject(Error(e.message));
      w.onmessage=({data:m})=>{if(m.kind==='result')resolve(m.value.cached);if(m.kind==='error')reject(Error(m.message))};
      w.postMessage({id:1,type:'prepare'});
    })}finally{w.terminate()}
  });
  assert(ready);await page.context().setOffline(true);await page.reload();
  const result=await page.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=800;c.height=600;
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,800,600);
    ctx.fillStyle='black';ctx.font='bold 36px Arial';
    for(const [i,[label,v]] of [['Tea','3.00'],['Soup','5.00'],['Subtotal','8.00'],['Tax','0.50'],['Total','8.50']].entries()){
      ctx.fillText(label,70,90+i*90);ctx.fillText(v,580,90+i*90);
    }
    const file=new File([await new Promise(r=>c.toBlob(r))],'test.png',{type:'image/png'});
    photos=[{file,rotation:0,crop:null}];drawPhotos();await $('scan').onclick();
    return {raw:$('raw').value,status:$('scanStatus').innerText,items:items.map(x=>x.price),total:$('printedTotal').value,evidence:!!BillocateEvidence.get($('raw').value)};
  });
  console.log(result);assert(result.evidence);assert.deepEqual(result.items,['3.00','5.00']);assert.equal(result.total,'8.50');
  assert.deepEqual(errors,[]);
  console.log('Offline photo scan with PP-OCRv6, import and total passed');
 }finally{await b?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
