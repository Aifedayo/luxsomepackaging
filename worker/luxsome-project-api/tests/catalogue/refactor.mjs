// Local regression tests against installed project. No network or production data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
const root=path.resolve(process.argv[2]||'.'), dir=path.join(root,'worker/luxsome-project-api/src');
const browser={window:{},URLSearchParams,document:{querySelector:()=>null,getElementById:()=>null,createElement:()=>({}),head:{append(){}}}};
vm.runInNewContext(fs.readFileSync(path.join(root,'js/retail-browse.js'),'utf8'),browser);
const B=browser.window.RetailBrowse;
assert.equal(B.groups.colour.length,4);
assert.equal(B.groups.size.length,3);
assert.equal(B.groups.style.length,5);
assert.equal(B.groups.branding.length,3);
assert.equal(Object.values(B.palette).flat().length,10);
assert.match(B.tiles('colour'),/Wine \/ Burgundy/);
assert.match(B.tiles('size'),/30 × 25 × 10 cm/);
assert.match(B.tiles('branding'),/full_wrap/);
assert.equal(B.colourMatch({colour_group:'faux_leather',color:'Black'},'','Black'),false);
assert.equal(B.colourMatch({colour_group:'linen',color:'Black'},'essentials','Black'),false);
assert.equal(B.colourMatch({colour_group:'linen',color:'Black'},'linen','Black'),true);
assert.equal(B.styleMatch({styles:['fixed_ribbon_lift_off']},'lift_off'),true);
assert.equal(B.brandingMatch({category:'gift_boxes',collection:'center_sleeve'},'sleeve'),true);
console.log('PASS shared storefront taxonomy, tile markup and client-side facet helpers');
const tmp=path.join(dir,'.catalogue-test-'+process.pid+'.mjs');
const source=fs.readFileSync(path.join(dir,'store.js'),'utf8');
fs.writeFileSync(tmp,source+'\nexport {validateProduct,saveProduct,listProducts};\n');
try {
 const {validateProduct,saveProduct,listProducts}=await import(pathToFileURL(tmp));
 const {TAXONOMY,canonicalColour,matchesStandard}=await import(pathToFileURL(path.join(dir,'catalogue-taxonomy.js')));
 const product=(overrides={})=>({name:'Test box',slug:'test-box',category:'gift_boxes',collection:'single_colour',color:'Black',colour_group:'linen',styles:['no_magnet'],status:'draft',specifications:{branding_style:'full_wrap'},variants:[{size_label:'small',sku:'TEST001',price_subunit:100000,stock_quantity:5,pack_quantity:1}],...overrides});
 for(const [id,name,w,d,h] of TAXONOMY.sizes){const r=validateProduct(product({variants:[{...product().variants[0],size_label:id}]}));assert.deepEqual([r.variants[0].width_cm,r.variants[0].depth_cm,r.variants[0].height_cm],[w,d,h]);}
 assert.equal(validateProduct(product()).specifications.branding_style,'full_wrap');
 assert.equal(canonicalColour('essentials','Burgundy'),'Wine / Burgundy');
 assert.throws(()=>validateProduct(product({colour_group:'linen',color:'Ivory'})));
 assert.throws(()=>validateProduct(product({colour_group:'faux_leather'})));
 assert.throws(()=>validateProduct(product({styles:['magnetic_closure','no_magnet']})));
 assert.throws(()=>validateProduct(product({specifications:{branding_style:'fake'}})));
 assert.throws(()=>validateProduct(product({variants:[{...product().variants[0],size_label:'a5_shallow'}]})));
 const old={category:'gift_boxes',colour_group:'essentials',color:'Ivory',styles_json:'["magnetic_closure"]'};
 const large={size_label:'large',width_cm:30,depth_cm:25,height_cm:9};
 const preserved=validateProduct(product({colour_group:'essentials',color:'Ivory',styles:['magnetic_closure'],variants:[{...product().variants[0],size_label:'large'}]}),old,[large]);
 assert.equal(preserved.variants[0].height_cm,9);
 assert.equal(matchesStandard(large),false);
 assert.equal(matchesStandard({...large,height_cm:10}),true);
 console.log('PASS worker validation, canonical shades, size dimensions, legacy preservation');
 // Test actual D1 schema locally, using SQLite and transactional D1-style statements.
 const sql=new DatabaseSync(':memory:');
 const migrationDir=path.join(dir,'../migrations');
 for(const name of ['0035_ecommerce_foundation.sql','0036_retail_browse_attributes.sql','0037_product_specifications.sql','0038_store_pack_quantities.sql']) sql.exec(fs.readFileSync(path.join(migrationDir,name),'utf8'));
 class Statement {
   constructor(q,args=[]){this.q=q;this.args=args}
   bind(...args){return new Statement(this.q,args)}
   async first(){return sql.prepare(this.q).get(...this.args)||null}
   async all(){return {results:sql.prepare(this.q).all(...this.args)}}
   execute(){const st=sql.prepare(this.q);return st.columns().length?{results:st.all(...this.args)}:{results:[],meta:st.run(...this.args)}}
 }
 const db={prepare:q=>new Statement(q),async batch(statements){sql.exec('BEGIN');try{const results=statements.map(s=>s.execute());sql.exec('COMMIT');return results}catch(e){sql.exec('ROLLBACK');throw e}}};
 const input=product({status:'active',images:['/assets/images/test.webp']});
 const saved=await saveProduct(db,input);
 assert.equal(saved.specifications.branding_style,'full_wrap');
 assert.deepEqual([saved.variants[0].width_cm,saved.variants[0].depth_cm,saved.variants[0].height_cm],[20,15,5]);
 assert.equal(saved.variants[0].stock_quantity,5);
 sql.prepare('UPDATE store_product_variants SET reserved_quantity=2,width_cm=11,depth_cm=11.5 WHERE id=?').run(saved.variants[0].id);
 const before=(await listProducts(db,true))[0];
 const edit={...input,id:saved.id,name:'Revised',variants:[{...before.variants[0],expected_stock_quantity:5}]};
 const after=await saveProduct(db,edit);
 assert.equal(after.variants[0].id,saved.variants[0].id);assert.equal(after.variants[0].reserved_quantity,2);assert.equal(after.variants[0].width_cm,11);
 assert.equal((await listProducts(db))[0].variants[0].available_quantity,3);
 assert.equal(B.sizeMatch(after,after.variants[0],'small'),false);
 await assert.rejects(()=>saveProduct(db,{...edit,variants:[{...edit.variants[0],expected_stock_quantity:2,stock_quantity:10}]}),/Stock changed/);
 await assert.rejects(()=>saveProduct(db,{...edit,variants:[{...edit.variants[0],pack_quantity:3}]}),/pack quantity/);
 sql.prepare('INSERT INTO store_product_variants(product_id,sku,size_label,width_cm,height_cm,depth_cm,price_subunit,stock_quantity,active) VALUES(?,?,?,?,?,?,?,?,?)').run(saved.id,'LEGACY-A5','a5_deep',23.5,10,17,120000,3,0);
 const all=(await listProducts(db,true))[0];
 const allUpdated=await saveProduct(db,{...edit,variants:all.variants.map(v=>({...v,expected_stock_quantity:v.stock_quantity}))});
 assert.equal(allUpdated.variants.length,2);assert.equal(allUpdated.variants.find(v=>v.sku==='LEGACY-A5').active,0);
 const publicRows=await listProducts(db);assert.equal(publicRows[0].variants.length,1);
 assert.equal(B.brandingMatch({category:'gift_boxes',collection:'band',specifications:{branding_style:''}},'band'),false);
 assert.equal(B.brandingMatch({category:'accessories',collection:'band',specifications:{branding_style:'band'}},'band'),false);
 console.log('PASS real schema create/edit, stock checks, reserved quantities, legacy multi-size and public listing');
 sql.close();
} finally {fs.unlinkSync(tmp);}
