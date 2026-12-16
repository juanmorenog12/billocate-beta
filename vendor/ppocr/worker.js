// Billocate v0.20 experimental worker. Derived from Claude's transferred PP-OCRv6 prototype.
// Dedicated worker: only public, pinned assets may enter CacheStorage. Receipt pixels remain in memory.
'use strict';
const SPECS=Object.freeze({
  "ort/ort.wasm.min.js": [
    53796,
    "b8a78c408c40da65fdc8ba0846f7b2948e92a4c6d6b23cc8e4165e428ad95443"
  ],
  "ort/ort-wasm-simd-threaded.mjs": [
    24738,
    "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3"
  ],
  "ort/ort-wasm-simd-threaded.wasm": [
    14848852,
    "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d"
  ],
  "models/ppocrv6-small/det.onnx": [
    9880512,
    "d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e"
  ],
  "models/ppocrv6-small/rec.onnx": [
    21159378,
    "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634"
  ],
  "models/ppocrv6-small/dict.json": [
    131078,
    "d8a5fa55a186d9d49846da3297a5b5cef4f49791d7bc0624d82ef984b22ea5bf"
  ]
});
const ROOT=new URL('./',self.location.href);
const CACHE='billocate-ppocr-assets:1:'+ROOT.href;
let det,rec,chars,cacheOK=true,working=false;
const notify=(id,kind,data={})=>self.postMessage({id,kind,...data});
async function digest(b){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function verify(name,b){const [size,hash]=SPECS[name];if(b.byteLength!==size||await digest(b)!==hash)throw Error('PP-OCR asset integrity: '+name);return b;}
async function loadAsset(name){
 if(!Object.hasOwn(SPECS,name))throw Error('Unknown PP-OCR asset');
 const url=new URL('assets/'+name,ROOT).href;
 let cache;
 try{cache=await caches.open(CACHE);}catch{cacheOK=false;}
 const saved=cache?await cache.match(url):null;
 if(saved){try{return await verify(name,await saved.arrayBuffer());}catch(e){await cache.delete(url);throw e;}}
 const response=await fetch(url,{cache:'no-store',credentials:'same-origin',redirect:'error'});
 if(!response.ok||response.redirected)throw Error('PP-OCR asset unavailable: '+name);
 const b=await verify(name,await response.arrayBuffer());
 if(cache){try{await cache.put(url,new Response(b));}catch{cacheOK=false;}}
 return b;
}
async function prepareAssets(id){
 let i=0;
 for(const name of Object.keys(SPECS)){await loadAsset(name);notify(id,'progress',{fraction:++i/6});}
 return {cached:cacheOK};
}
async function init(id){
 if(det&&rec)return {threads:1,cached:cacheOK};
 let i=0;const get=async name=>{const b=await loadAsset(name);notify(id,'progress',{fraction:++i/6});return b;};
 const js=await get('ort/ort.wasm.min.js'),mjs=await get('ort/ort-wasm-simd-threaded.mjs'),wasm=await get('ort/ort-wasm-simd-threaded.wasm');
 const jsURL=URL.createObjectURL(new Blob([js],{type:'text/javascript'}));
 const mjsURL=URL.createObjectURL(new Blob([mjs],{type:'text/javascript'}));
 try{
  importScripts(jsURL);
  if(typeof ort==='undefined'||!ort.InferenceSession)throw Error('ONNX Runtime unavailable');
  ort.env.wasm.numThreads=1;ort.env.wasm.simd=true;ort.env.wasm.proxy=false;
  ort.env.wasm.wasmPaths={mjs:mjsURL};ort.env.wasm.wasmBinary=wasm;
  const options={executionProviders:['wasm'],graphOptimizationLevel:'all'};
  det=await ort.InferenceSession.create(new Uint8Array(await get('models/ppocrv6-small/det.onnx')),options);
  rec=await ort.InferenceSession.create(new Uint8Array(await get('models/ppocrv6-small/rec.onnx')),options);
  const dict=JSON.parse(new TextDecoder().decode(await get('models/ppocrv6-small/dict.json')));
  chars=buildAlphabet(dict);
  return {threads:1,cached:cacheOK};
 }finally{URL.revokeObjectURL(jsURL);URL.revokeObjectURL(mjsURL);}
}
// ONNX rec output has 18,710 classes; the transferred 18,709-entry dictionary already ends in a space.
function buildAlphabet(dict){
 if(!Array.isArray(dict)||dict.length!==18709||dict[dict.length-1]!==' '||dict.some(c=>typeof c!=='string'||!c.length))throw Error('Unexpected PP-OCR dictionary');
 return ['',...dict];
}
// Same detector, recognizer and spatial grouping parameters as the transfer benchmark.
// The app already applies the RC2 grayscale/contrast/crop/rotation stage once.
const D={multiple:32,mean:[.485,.456,.406],std:[.229,.224,.225],thresh:.3,boxThresh:.6,unclip:1.5,minSide:3};
const R={height:48,minWidth:320,maxWidth:3200,batch:8,mean:.5,std:.5};
function chwBGR(data,w,h,mean,std,off,out,W=w){
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=(y*w+x)*4,o=off+y*W+x,plane=h*W;
  out[o]=(data[p+2]/255-mean[0])/std[0];out[o+plane]=(data[p+1]/255-mean[1])/std[1];out[o+2*plane]=(data[p]/255-mean[2])/std[2];
 }
 return out;
}
function components(prob,w,h,thresh){
 const lab=new Int32Array(w*h),boxes=[],st=[];let n=0;
 for(let i=0;i<w*h;i++){
  if(prob[i]<=thresh||lab[i])continue;n++;let x0=w,y0=h,x1=0,y1=0,cnt=0,sum=0,mx=0,my=0,mxx=0,myy=0,mxy=0;st.push(i);lab[i]=n;
  while(st.length){
   const j=st.pop(),x=j%w,y=(j/w)|0;cnt++;sum+=prob[j];mx+=x;my+=y;mxx+=x*x;myy+=y*y;mxy+=x*y;
   if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
   if(x>0&&prob[j-1]>thresh&&!lab[j-1]){lab[j-1]=n;st.push(j-1);}
   if(x<w-1&&prob[j+1]>thresh&&!lab[j+1]){lab[j+1]=n;st.push(j+1);}
   if(y>0&&prob[j-w]>thresh&&!lab[j-w]){lab[j-w]=n;st.push(j-w);}
   if(y<h-1&&prob[j+w]>thresh&&!lab[j+w]){lab[j+w]=n;st.push(j+w);}
  }
  {const ux=mx/cnt,uy=my/cnt,cxx=mxx/cnt-ux*ux,cyy=myy/cnt-uy*uy,cxy=mxy/cnt-ux*uy,th=0.5*Math.atan2(2*cxy,cxx-cyy),tr=cxx+cyy,de=Math.sqrt(Math.max(0,(cxx-cyy)**2/4+cxy*cxy)),l1=tr/2+de,l2=Math.max(0,tr/2-de);
   boxes.push({x0,y0,x1,y1,score:sum/cnt,ang:Math.abs(th)<0.35?th:0,ux,uy,len:Math.sqrt(12*l1)+1,thick:Math.sqrt(12*l2)+1});}
 }
 return boxes;
}
function horizontalRows(items){
 const its=items.map((it,id)=>({...it,id,cy:(it.y0+it.y1)/2,h:it.y1-it.y0})).sort((a,b)=>a.cy-b.cy),rows=[];
 for(const it of its){
  const r=rows.find(r=>Math.abs(it.cy-r.cy)<.5*Math.min(it.h,r.h));
  if(r){r.its.push(it);r.cy=r.its.reduce((a,x)=>a+x.cy,0)/r.its.length;r.h=r.its.reduce((a,x)=>a+x.h,0)/r.its.length;}
  else rows.push({cy:it.cy,h:it.h,its:[it]});
 }
 return rows;
}
// Match by detection identity, even for several items with the same price.
function partners(rows){
 const sets=new Map();
 for(const row of rows){
  const names=row.its.filter(x=>!moneyBox(x)).map(x=>x.id).sort((a,b)=>a-b).join(',');
  for(const x of row.its)if(moneyBox(x))sets.set(x.id,names);
 }
 return sets;
}
function moneyBox(it){return /\d[.,]\d{2}\s*[A-Z]{0,2}$/i.test(it.text.trim());}
function toRows(items){
 if(!items.length)return {text:'',map:[]};
 const its=items.map((it,id)=>({...it,id,cx_:it.cx??(it.x0+it.x1)/2,cy_:it.cy??(it.y0+it.y1)/2,h_:it.rh??(it.y1-it.y0),s_:Math.tan(it.ang||0)})).sort((a,b)=>a.cy_-b.cy_);
 const long=its.filter(i=>(i.rw||0)>3*i.h_).map(i=>i.s_).sort((a,b)=>a-b);const g=long.length?long[long.length>>1]:0;
 const rows=[];
 for(const it of its){let best=null,bd=1e9;
  for(const r of rows.slice(-8)){const ref=r.its.reduce((a,b)=>((b.rw||0)>(a.rw||0)?b:a));const s=Math.abs(ref.s_-g)<0.02?ref.s_:g;
   const yAt=ref.cy_+s*(it.cx_-ref.cx_),d=Math.abs(it.cy_-yAt),h=Math.min(it.h_,ref.h_);
   if(d<.5*h&&d<bd&&!r.its.some(x=>x.x1>it.x0+2&&it.x1>x.x0+2)){bd=d;best=r;}}
  if(best)best.its.push(it);else rows.push({its:[it]});}
 const key=r=>{const ref=r.its.reduce((a,b)=>((b.rw||0)>(a.rw||0)?b:a));return ref.cy_-g*ref.cx_;};
 rows.sort((a,b)=>key(a)-key(b));
 // S-01: an amount whose row partner differs between the horizontal and the tilted
 // grouping is ambiguous. Mark the rows of that amount and of both candidate partners.
 const baseline=partners(horizontalRows(items)),tilted=partners(rows),riskIds=new Set();
 for(const [id,names] of tilted){
  const before=baseline.get(id);if(before===names)continue;
  riskIds.add(id);for(const set of [before,names])if(set)for(const n of set.split(','))riskIds.add(Number(n));
 }
 const x0=Math.min(...its.map(i=>i.x0)),cws=its.map(i=>(i.x1-i.x0)/Math.max(1,i.text.length)).sort((a,b)=>a-b),cw=cws[cws.length>>1]||10;
 let text='';const map=[];
 rows.forEach(r=>{let line='';const lm=[],risky=r.its.some(x=>riskIds.has(x.id));
  for(const it of r.its.sort((a,b)=>a.x0-b.x0)){const col=Math.round((it.x0-x0)/cw),pad=Math.max(line?1:0,col-line.length);
   line+=' '.repeat(pad);for(let p=0;p<pad;p++)lm.push(null);for(let k=0;k<it.text.length;k++){const c=it.chars[k]||null;lm.push(c&&risky?{...c,risk:true}:c);}line+=it.text;}
  const t=line.trimEnd();text+=t+'\n';map.push(...lm.slice(0,t.length),null);});
 // Beta 1.19: the competing horizontal reading, as plain text, lets Smart Review drop the
 // tilt doubt when only the chosen reading adds up (see review.js altSettles).
 let altText=null;
 if(riskIds.size){altText='';for(const r of horizontalRows(items).sort((a,b)=>a.cy-b.cy)){let line='';for(const it of r.its.sort((a,b)=>a.x0-b.x0)){const col=Math.round((it.x0-x0)/cw),pad=Math.max(line?1:0,col-line.length);line+=' '.repeat(pad)+it.text;}altText+=line.trimEnd()+'\n';}}
 return {text,map,associationRisk:riskIds.size>0,altText};
}
function disposeTensor(x){try{x?.dispose?.();}catch{}}
async function detect(canvas,limit){
 const W=canvas.width,H=canvas.height,scale=Math.min(1,limit/Math.max(W,H)),dw=Math.max(32,Math.round(W*scale/32)*32),dh=Math.max(32,Math.round(H*scale/32)*32);
 const c=new OffscreenCanvas(dw,dh),cx=c.getContext('2d',{willReadFrequently:true});cx.drawImage(canvas,0,0,dw,dh);
 const input=new ort.Tensor('float32',chwBGR(cx.getImageData(0,0,dw,dh).data,dw,dh,D.mean,D.std,0,new Float32Array(3*dw*dh)),[1,3,dh,dw]);
 let outputs,boxes;
 try{
  outputs=await det.run({[det.inputNames[0]]:input});const prob=outputs[det.outputNames[0]].data,sx=W/dw,sy=H/dh;
  if(prob.length!==dw*dh)throw Error('Unexpected detector dimensions');
  boxes=components(prob,dw,dh,D.thresh).filter(b=>b.score>=D.boxThresh&&(b.x1-b.x0)>=D.minSide&&(b.y1-b.y0)>=D.minSide).map(b=>{
   const bw=b.x1-b.x0+1,bh=b.y1-b.y0+1,d=bw*bh*D.unclip/(2*(bw+bh));
   const dr=b.len*b.thick*D.unclip/(2*(b.len+b.thick));return {x0:Math.max(0,(b.x0-d)*sx),y0:Math.max(0,(b.y0-d)*sy),x1:Math.min(W,(b.x1+1+d)*sx),y1:Math.min(H,(b.y1+1+d)*sy),detScore:b.score,ang:Math.atan2(Math.sin(b.ang)*sy,Math.cos(b.ang)*sx),cx:(b.ux+.5)*sx,cy:(b.uy+.5)*sy,rw:(b.len+2*dr)*sx,rh:(b.thick+2*dr)*sy};
  });
 }finally{disposeTensor(input);if(outputs)Object.values(outputs).forEach(disposeTensor);c.width=c.height=1;}
 return boxes;
}
async function recognize(canvas){
 const W=canvas.width,H=canvas.height;
 let boxes=await detect(canvas,1600);
 // Keep full resolution for recognition. Retry detection for sparse or small print.
 if(Math.max(W,H)>1600&&(boxes.length<4||boxes.some(b=>b.rw>3*b.rh&&b.rh*1600/Math.max(W,H)<12))){
  boxes=await detect(canvas,2200);
 }
 // Refuse pathological pages rather than allocating unbounded recognition buffers.
 if(boxes.length>3000)throw Error('Too many text regions');
 const order=boxes.map((b,i)=>({i,b,ratio:Math.abs(b.ang)>0.0175?b.rw/b.rh:(b.x1-b.x0)/(b.y1-b.y0)})).sort((a,b)=>a.ratio-b.ratio),out=new Array(boxes.length);
 for(let k=0;k<order.length;k+=R.batch){
  const grp=order.slice(k,k+R.batch),Wm=Math.min(R.maxWidth,Math.ceil(R.height*Math.max(R.minWidth/R.height,...grp.map(g=>g.ratio))));
  const buf=new Float32Array(grp.length*3*R.height*Wm),widths=[];
  grp.forEach((g,n)=>{
   const w=Math.max(1,Math.min(Wm,Math.ceil(R.height*g.ratio)));widths.push(w);
   const cc=new OffscreenCanvas(w,R.height),c2=cc.getContext('2d',{willReadFrequently:true});
   if(Math.abs(g.b.ang)>0.0175){c2.fillStyle="#fff";c2.fillRect(0,0,w,R.height);c2.save();c2.scale(w/g.b.rw,R.height/g.b.rh);c2.translate(g.b.rw/2,g.b.rh/2);c2.rotate(-g.b.ang);c2.translate(-g.b.cx,-g.b.cy);c2.drawImage(canvas,0,0);c2.restore();}else c2.drawImage(canvas,g.b.x0,g.b.y0,g.b.x1-g.b.x0,g.b.y1-g.b.y0,0,0,w,R.height);
   chwBGR(c2.getImageData(0,0,w,R.height).data,w,R.height,[.5,.5,.5],[.5,.5,.5],n*3*R.height*Wm,buf,Wm);cc.width=cc.height=1;
  });
  const x=new ort.Tensor('float32',buf,[grp.length,3,R.height,Wm]);let result;
  try{
   result=await rec.run({[rec.inputNames[0]]:x});const y=result[rec.outputNames[0]],[N,L,C]=y.dims,yd=y.data,step=Wm/L;
   if(N!==grp.length||C!==chars.length||!L)throw Error('Unexpected recognizer dimensions');
   grp.forEach((g,n)=>{
    const glyphs=[];let prev=0;
    for(let l=0;l<L;l++){
     let best=0,bv=-1;const off=(n*L+l)*C;
     for(let q=0;q<C;q++){const v=yd[off+q];if(v>bv){bv=v;best=q;}}
     if(best!==0&&best===prev&&glyphs.length){const gl=glyphs[glyphs.length-1];gl.t1=l;gl.probs.push(bv);}
     else if(best!==0&&best<chars.length)glyphs.push({ch:chars[best],t0:l,t1:l,probs:[bv]});
     prev=best;
    }
    const sc=(g.b.x1-g.b.x0)/widths[n],outChars=[];
    for(const gl of glyphs){
     const a=Math.min(gl.t0*step,widths[n]),b=Math.min((gl.t1+1)*step,widths[n]);
     const ch={ch:gl.ch,conf:gl.probs.reduce((a,b)=>a+b,0)/gl.probs.length,minConf:Math.min(...gl.probs),x0:g.b.x0+a*sc,x1:g.b.x0+b*sc,y0:g.b.y0,y1:g.b.y1};
     // Map the rotated crop back to the photo before showing evidence.
     if(Math.abs(g.b.ang)>0.0175){
      const {ang,cx,cy,rw,rh}=g.b,cos=Math.cos(ang),sin=Math.sin(ang);
      const u=((a+b)/2/widths[n]-.5)*rw,half=(b-a)*rw/(2*widths[n]);
      const dx=half*cos+rh/2*Math.abs(sin),dy=half*Math.abs(sin)+rh/2*cos;
      ch.x0=Math.max(0,cx+u*cos-dx);ch.x1=Math.min(W,cx+u*cos+dx);
      ch.y0=Math.max(0,cy+u*sin-dy);ch.y1=Math.min(H,cy+u*sin+dy);
     }
     for(let i=0;i<gl.ch.length;i++)outChars.push(ch);
    }
    const conf=glyphs.length?glyphs.reduce((a,gl)=>a+gl.probs[0],0)/glyphs.length:0;
    let text=glyphs.map(gl=>gl.ch).join('');const lead=text.length-text.trimStart().length;text=text.trim();
    out[g.i]={text,conf,chars:outChars.slice(lead,lead+text.length),...g.b};
   });
  }finally{disposeTensor(x);if(result)Object.values(result).forEach(disposeTensor);}
 }
 const items=out.filter(o=>o&&o.text),lay=toRows(items);
 return {...lay,confidence:items.length?100*items.reduce((a,x)=>a+x.conf,0)/items.length:0,boxes:boxes.length,width:W,height:H};
}
self.onmessage=async({data:m})=>{
 const id=m?.id;
 if(working){notify(id,'error',{message:'PP-OCR worker busy'});return;}
 working=true;
 try{
  let value;
  if(m.type==='prepare')value=await prepareAssets(id);
  else if(m.type==='init')value=await init(id);
  else if(m.type==='scan'){
   if(!det||!rec)throw Error('PP-OCR not initialized');
   const {width,height,pixels}=m;
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||Math.max(width,height)>2200||!(pixels instanceof ArrayBuffer)||pixels.byteLength!==width*height*4)throw Error('Invalid image dimensions');
   const c=new OffscreenCanvas(width,height);
   try{c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels),width,height),0,0);value=await recognize(c);}finally{c.width=c.height=1;}
  }else throw Error('Unknown PP-OCR operation');
  notify(id,'result',{value});
 }catch(e){notify(id,'error',{message:String(e?.message||e).slice(0,200)});}finally{working=false;}
};
