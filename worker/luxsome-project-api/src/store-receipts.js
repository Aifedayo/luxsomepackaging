// Dependency-free PDF writer for the Worker runtime. Standard PDF fonts use ASCII.
export function receiptPdf(r) {
 const s=JSON.parse(r.snapshot_json), o=s.order;
 const money=n=>'NGN '+(n/100).toFixed(2);
 const ascii=x=>String(x??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\x20-\x7e]/g,'?');
 const esc=x=>ascii(x).replace(/[\\()]/g,'\\$&');
 const pages=[];let lines=[],y=780;
 function line(t,size=11,bold=false){if(y<65){pages.push(lines.join('\n'));lines=[];y=780;} lines.push(`BT /${bold?'F2':'F1'} ${size} Tf 0.29 0.15 0.11 rg 48 ${y} Td (${esc(t)}) Tj ET`);y-=size+9;}
 function wrap(t){const a=ascii(t);for(let i=0;i<a.length;i+=82)line(a.slice(i,i+82));}
 line('LUXSOME PACKAGING',22,true);line('PAYMENT RECEIPT',18,true);line(r.receipt_number);line('Issued: '+r.issued_at);line('Order: '+o.order_reference);wrap('Received from: '+o.customer_name);wrap('Payment: '+s.provider+' | '+s.reference);line('ITEMS',13,true);
 for(const i of s.items){wrap(i.product_name+' | '+i.sku);wrap(`${i.quantity} pack(s) x ${i.pack_quantity||1} unit(s) | ${money(i.unit_price_subunit)} per pack | ${money(i.line_total_subunit)}`);}
 line('Subtotal: '+money(o.subtotal_subunit));line('Delivery: '+money(o.delivery_fee_subunit));line('TOTAL PAID: '+money(o.total_subunit),17,true);line('Balance due at issuance: NGN 0.00');line('Thank you for choosing Luxsome Packaging.');line('www.luxsomepackaging.com');pages.push(lines.join('\n'));
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];const kids=[];
 for(const p of pages){const id=objs.length+1;kids.push(id+' 0 R');objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${id+1} 0 R >>`,`<< /Length ${p.length} >>\nstream\n${p}\nendstream`);}
 objs[1]=`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;let pdf='%PDF-1.4\n',offsets=[0];objs.forEach((v,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${v}\nendobj\n`;});const x=pdf.length;pdf+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;return btoa(pdf);
}
export async function ensureReceipt(db,id){
 const existing=await db.prepare('SELECT * FROM store_receipts WHERE order_id=?').bind(id).first();if(existing)return existing;
 const o=await db.prepare("SELECT id,order_reference,customer_name,subtotal_subunit,delivery_fee_subunit,total_subunit,paid_at FROM store_orders WHERE id=? AND payment_status='paid'").bind(id).first();if(!o)return null;
 const p=await db.prepare("SELECT provider,provider_reference FROM store_payments WHERE order_id=? AND status='success' ORDER BY id LIMIT 1").bind(id).first();if(!p)return null;
 const items=(await db.prepare('SELECT product_name,sku,quantity,pack_quantity,unit_price_subunit,line_total_subunit FROM store_order_items WHERE order_id=? ORDER BY id').bind(id).all()).results;
 const now=new Date().toISOString(),number=`LXS-RTL-RCP-${now.slice(0,4)}-${String(id).padStart(8,'0')}`;
 await db.prepare("INSERT OR IGNORE INTO store_receipts(order_id,receipt_number,issued_at,snapshot_json) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM store_orders WHERE id=? AND payment_status='paid')").bind(id,number,now,JSON.stringify({order:o,items,provider:p.provider,reference:p.provider_reference}),id).run();return db.prepare('SELECT * FROM store_receipts WHERE order_id=?').bind(id).first();
}
