export const TAXONOMY={"families":[["essentials","Essentials",[["Black","#202020"],["Ivory","#eee8d5"],["Wine / Burgundy","#642039"],["Pink","#e7a7b7"],["White","#ffffff"]]],["linen","Linen",[["Black","#242424"],["Sage Green","#9cae8d"],["Red","#a82d38"]]],["natural","Natural",[["Kraft","#ba9569"]]],["africa_geo_prints","Africa Geo Prints",[["Geometric Patterns","#b88954"]]]],"sizes":[["small","Small",20,15,5],["medium","Medium",25,20,8],["large","Large",30,25,10]],"styles":[["magnetic_closure","Magnetic"],["no_magnet","No-magnet"],["changeable_ribbon","Changeable ribbon"],["fixed_ribbon","Fixed ribbon"],["lift_off","Lift-off box"]],"branding":[["band","Band"],["sleeve","Sleeve"],["full_wrap","Full wrap"]]};
// Canonical public catalogue; legacy rows are not rewritten.
export const canonicalShade = value => {
 const key=String(value||'').trim().toLowerCase().replace(/[\s_-]+/g,' ');
 return ({wine:'wine / burgundy',burgundy:'wine / burgundy','wine/burgundy':'wine / burgundy','wine / burgundy':'wine / burgundy','pale pink':'pink','geometric pattern':'geometric patterns'})[key]||key;
};
export const shadeAliases = value => {
 const key=canonicalShade(value);
 return key==='wine / burgundy'?['wine','burgundy','wine/burgundy','wine / burgundy']:key==='pink'?['pink','pale pink']:key==='geometric patterns'?['geometric pattern','geometric patterns']:[key];
};
export const canonicalColour=(group,value)=>TAXONOMY.families.find(([id])=>id===group)?.[2].find(([name])=>canonicalShade(name)===canonicalShade(value))?.[0]||'';
export const standardDimensions = size => {
 const row=TAXONOMY.sizes.find(([id])=>id===size);
 return row?[row[2],row[4],row[3]]:null; // DB width, height, depth
};
export const matchesStandard = (variant,size=variant.size_label) => {
 const dims=standardDimensions(size);
 return !!dims&&dims.every((n,i)=>n===Number([variant.width_cm,variant.height_cm,variant.depth_cm][i]));
};
export const canonicalStyles=styles=>[...new Set(styles.flatMap(s=>s==='fixed_ribbon_lift_off'?['fixed_ribbon','lift_off']:s==='rimmed_lift_off'?['lift_off']:[s]))];
