(()=>{
'use strict';
if(!/^\/store\/size\/?$/.test(location.pathname))return;
const app=document.getElementById('app');if(!app)return;
let unit='cm';
const originals=new WeakMap();
const pattern=/\b(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*cm\b/gi;
const convert=s=>s.replace(pattern,(_,a,b,c)=>[a,b,c].map(n=>(Number(n)/2.54).toFixed(2)).join(' × ')+' in');
function refresh(){
 observer.disconnect();
 try{
 const anchor=app.querySelector('.v4-intro,.rc-hero');
 if(anchor&&!app.querySelector('.size-unit-toolbar')){
 const bar=document.createElement('div');bar.className='size-unit-toolbar';
 bar.innerHTML='<span>Measurements</span><div class="size-unit-switch" role="group" aria-label="Measurement unit"><button type="button" data-unit="cm">CM</button><button type="button" data-unit="in">INCHES</button></div>';
 anchor.after(bar);
 bar.addEventListener('click',e=>{const b=e.target.closest('button[data-unit]');if(!b)return;unit=b.dataset.unit;refresh();});
 }
 const bar=app.querySelector('.size-unit-toolbar');if(bar){bar.dataset.unit=unit;bar.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.unit===unit)));}
 const walker=document.createTreeWalker(app,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('script,style,svg,.size-unit-toolbar')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
 while(walker.nextNode()){
 const n=walker.currentNode;let original=originals.get(n);
 if(original&&n.nodeValue!==original&&n.nodeValue!==convert(original))original=undefined;
 if(!original){pattern.lastIndex=0;if(!pattern.test(n.nodeValue))continue;original=n.nodeValue;originals.set(n,original);}
 const next=unit==='in'?convert(original):original;if(n.nodeValue!==next)n.nodeValue=next;
 }
 }finally{observer.observe(app,{childList:true,subtree:true,characterData:true});}
}
const observer=new MutationObserver(refresh);refresh();
})();
