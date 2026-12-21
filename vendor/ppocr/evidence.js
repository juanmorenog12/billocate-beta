// Billocate evidence bridge. No receipt text, photos or confidence maps are persisted.
// Coordinates refer to the decoded original image, not EXIF-encoded raw pixels.
const BillocateEvidence=(()=>{
 'use strict';
 let current=null;
 function clear(){current=null;}
 function get(text){return current&&current.text===text?current:null;}
 function save(bundle){current=bundle&&bundle.map.length===bundle.text.length?bundle:null;}
 function geometry(width,height,rotation,crop){
  const g=cropGeometry(width,height,rotation,crop,2200);
  return {originalWidth:width,originalHeight:height,width:g.width,height:g.height,rotation,scale:g.scale,ow:g.ow,oh:g.oh,c:g.c};
 }
 function inversePoint(x,y,g){
  const a=g.rotation*Math.PI/180,cos=Math.cos(a),sin=Math.sin(a);
  const rx=x/g.scale-(g.ow/2-g.c.x*g.ow),ry=y/g.scale-(g.oh/2-g.c.y*g.oh);
  return {x:Math.max(0,Math.min(g.originalWidth,cos*rx+sin*ry+g.originalWidth/2)),y:Math.max(0,Math.min(g.originalHeight,-sin*rx+cos*ry+g.originalHeight/2))};
 }
 function originalBox(box,g){
  if(!box||!g||![box.x0,box.x1,box.y0,box.y1,box.conf,box.minConf].every(Number.isFinite)||box.x0<0||box.y0<0||box.x1>g.width||box.y1>g.height||box.x0>box.x1||box.y0>box.y1||box.minConf<0||box.minConf>1||box.conf<0||box.conf>1)return null;
  const p=[inversePoint(box.x0,box.y0,g),inversePoint(box.x1,box.y0,g),inversePoint(box.x1,box.y1,g),inversePoint(box.x0,box.y1,g)];
  return {x0:Math.min(...p.map(v=>v.x)),y0:Math.min(...p.map(v=>v.y)),x1:Math.max(...p.map(v=>v.x)),y1:Math.max(...p.map(v=>v.y)),conf:box.conf,minConf:box.minConf,...(box.risk===true?{risk:true}:{}),...(box.spatial6===true?{spatial6:true}:{})};
 }
 async function preparePhoto(file,rotation,crop){
  const im=await decodePhoto(file),g=geometry(im.naturalWidth,im.naturalHeight,rotation,crop),canvas=drawCroppedImage(im,rotation,crop,2200),ctx=canvas.getContext('2d');releasePhoto(im);
  ctx.setTransform(1,0,0,1,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height),d=data.data;
  // Exactly the RC2 grayscale and contrast transform. Do not apply it twice.
  for(let i=0;i<d.length;i+=4){let y=.299*d[i]+.587*d[i+1]+.114*d[i+2];y=Math.max(0,Math.min(255,(y-128)*1.18+128));d[i]=d[i+1]=d[i+2]=y;}
  ctx.putImageData(data,0,0);return {canvas,g};
 }
 function pageLines(page,photoIndex){
  if(typeof page.text!=='string'||!Array.isArray(page.map)||page.map.length!==page.text.length)return null;
  let offset=0;const out=[];
  for(const line of page.text.split(/\n/)){
   const t=line.trim(),start=offset+line.length-line.trimStart().length;
   if(t){const map=page.map.slice(start,start+t.length).map(b=>{const box=originalBox(b,page.g);return box?{...box,photoIndex}:null;});out.push({text:t,map});}
   offset+=line.length+1;
  }
  return out;
 }
 function merge(pages,canonical,ordered){
  // Use the same ordering and deduplication rule as the financial parser. Fail closed if outputs disagree.
  const used=new Set(),indexed=[];
  for(const t of ordered){
   const i=pages.findIndex((p,j)=>!used.has(j)&&p.text===t);
   if(i<0)return null;used.add(i);
   const lines=pageLines(pages[i],i);if(!lines)return null;indexed.push(lines);
  }
  if(used.size!==pages.length)return null;
  const key=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
  let merged=[];
  for(const next of indexed){
   if(!next.length)continue;
   if(!merged.length){merged=next.slice();continue;}
   let k=0;
   for(let n=Math.min(merged.length,next.length,40);n>0;n--){
    if(merged.slice(-n).every((x,j)=>key(x.text)===key(next[j].text))){k=n;break;}
   }
   if(k>=2&&new Set(next.slice(0,k).map(x=>key(x.text))).size>=2)merged.push(...next.slice(k));
   else merged.push(...next);
  }
  const text=merged.map(x=>x.text).join('\n'),map=[];
  merged.forEach((x,i)=>{if(i)map.push(null);map.push(...x.map);});
  if(text!==canonical||map.length!==text.length)return null;
  return {text,map,path14:pages.length===1?pages[0].path14:[],role8:pages.length===1?pages[0].role8:[],links6:pages.length===1?pages[0].links6:[],associationRisk:pages.some(p=>p.associationRisk),altText:pages.length===1&&typeof pages[0].altText==='string'?pages[0].altText:null,photos:pages.map((p,photoIndex)=>({photoIndex,file:p.file,width:p.g.originalWidth,height:p.g.originalHeight}))};
 }
 function span(bundle,start,end){
  if(!bundle||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>bundle.text.length)return null;
  const chars=bundle.map.slice(start,end),text=bundle.text.slice(start,end);
  // Every non-whitespace character must have evidence; never assign a different occurrence by matching value.
  if(chars.some((b,i)=>!b&&!/\s/.test(text[i])))return null;
  const boxes=chars.filter(Boolean);if(!boxes.length||new Set(boxes.map(x=>x.photoIndex)).size!==1)return null;
  return {text,photoIndex:boxes[0].photoIndex,minConf:Math.min(...boxes.map(x=>x.minConf)),meanConf:boxes.reduce((s,x)=>s+x.conf,0)/boxes.length,x0:Math.min(...boxes.map(x=>x.x0)),y0:Math.min(...boxes.map(x=>x.y0)),x1:Math.max(...boxes.map(x=>x.x1)),y1:Math.max(...boxes.map(x=>x.y1)),risk:boxes.some(x=>x.risk===true)};
 }
 return {clear,get,save,geometry,inversePoint,originalBox,preparePhoto,pageLines,merge,span};
})();
