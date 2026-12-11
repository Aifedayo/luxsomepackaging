(function(){
'use strict';
const page=document.body.dataset.page;
if(page==='policy'){try{const c=JSON.parse(localStorage.getItem('luxsome-store-cart')||'[]');document.querySelector('#count').textContent=c.reduce((s,i)=>s+i.quantity,0)}catch{}}
if(!window.LUXSOME?.isProduction)return;
window.dataLayer=window.dataLayer||[];
window.gtag=window.gtag||function(){window.dataLayer.push(arguments)};
const tag=document.createElement('script');tag.async=true;tag.src='https://www.googletagmanager.com/gtag/js?id=G-V60ML76E25';document.head.append(tag);
// Never send order tokens, payment references, or customer details to GA.
const safeUrl=location.origin+location.pathname+(page==='product'?'?slug='+encodeURIComponent(new URLSearchParams(location.search).get('slug')||''):'');
const context={page_location:safeUrl,page_referrer:'',page_title:document.title};
gtag('js',new Date());gtag('config','G-V60ML76E25',{send_page_view:false,...context});gtag('event','page_view',context);
function event(name,params){try{gtag('event',name,{...params,...context})}catch{}}
const sent=new Set();
function purchase(o){if(o.payment_status!=='paid')return;const key='luxsome-ga-purchase-'+o.order_reference;if(sent.has(key))return;try{if(localStorage.getItem(key))return;localStorage.setItem(key,'1')}catch{}sent.add(key);event('purchase',{transaction_id:o.order_reference,currency:o.currency,value:o.subtotal_subunit/100,shipping:o.delivery_fee_subunit/100,items:o.items.map(i=>({item_id:i.sku,item_name:i.product_name,item_variant:i.size_label,price:i.unit_price_subunit/100,quantity:i.quantity}))})}
window.LuxsomeStoreAnalytics={event,purchase};
})();
