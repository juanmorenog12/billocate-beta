// Synthetic, independent of real receipts and the blind dataset.
// Run with Node from a full clone of the repository.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const current=fs.readFileSync(path.join(root,'vendor/ppocr/review.js'),'utf8');
const baseline=execFileSync('git',['show','84fad4dec7f3d8ba3eef8777480179af328932e3:vendor/ppocr/review.js'],{cwd:root,encoding:'utf8'});
function run(source,c){
 const start=source.indexOf(' function conflictingQuantity('),end=source.indexOf(' // A product name wrapped',start);
 assert(start>=0&&end>start);
 const check=new Function('state','g','qty','price',source.slice(start,end)+'\nreturn conflictingQuantity(g,qty,price);');
 return check(c.state,c.g,c.qty,c.price);
}
function fixture(following,role,verified=true,direct=true,reconciled=true){
 const first='Tea 10.00',raw=first+'\n'+following,at=first.length+1;
 const g={name:'Tea',priceTrace:{direct:true,value:1000,records:[{rows:[{start:0,end:first.length}],token:{start:4,end:first.length}}]}};
 const tr={direct,records:[{rows:[{start:at,end:raw.length}],token:{start:at+following.lastIndexOf(' ')+1,end:raw.length}}]};
 return {state:{bundle:{text:raw},groups:new Map([['g1',g]]),refTrace:new Map(role==='ref'?[['tax',tr]]:[]),feeTrace:new Map(role==='fee'?[['f1',tr]]:[]),verified,reconciled},g,qty:1,price:1000};
}
const cases=[
 ['tax',fixture('Tax 1.00','ref'),false],
 ['tip',fixture('Tip 2.00','ref'),false],
 ['fee',fixture('Service 2.50','fee'),false],
 ['discount',fixture('Discount -2.00','fee'),false],
 ['actual unit detail',fixture('2 @ 5.00','none'),true],
 ['BLC not verified',fixture('Tax 1.00','ref',false),true],
 ['indirect trace',fixture('Tax 1.00','ref',true,false),true],
 ['untraced next row',fixture('Unknown 2.00','none'),true],
 ['not reconciled',fixture('Tax 1.00','ref',true,true,false),true],
];
const changed=fixture('Tax 1.00','ref');changed.g.priceTrace.value=1200;cases.push(['changed product amount',changed,true]);
const results=cases.map(([name,c,expected])=>({name,before:run(baseline,c),after:run(current,c),expected}));
console.table(results);
assert(results.every(r=>r.after===r.expected));
const falseBefore=results.filter(r=>!r.expected&&r.before).length,falseAfter=results.filter(r=>!r.expected&&r.after).length;
assert.equal(falseBefore,4);assert.equal(falseAfter,0);
assert(results.filter(r=>r.expected).every(r=>r.before&&r.after));
console.log(JSON.stringify({falseBefore,falseAfter,retained:results.filter(r=>r.expected).length}));
