from pathlib import Path
import re
root=Path.cwd()
js=root/'js/retail-browse.js'
s=js.read_text()
pattern=r'\.rb-swatch\.rb-paper\{[^}]*\}'
replacement='.rb-swatch.rb-paper{border-radius:50%!important;clip-path:none!important;aspect-ratio:1;background:conic-gradient(color-mix(in srgb,var(--shade),white 35%) 0deg 120deg,var(--shade) 120deg 240deg,color-mix(in srgb,var(--shade),black 35%) 240deg 360deg)!important;position:relative}'
s,n=re.subn(pattern,replacement,s)
if not n: raise SystemExit('Expected swatch rule not found; no changes made.')
js.write_text(s)
anchor=re.compile(r'(<a\b[^>]*href=["\']/(shop|store)/["\'][^>]*>)(\s*)([^<]*?)(\s*)(</a>)',re.I|re.S)
def links(block):
 def rename(m):return m[1]+m[3]+('Bespoke Packaging' if m[2]=='shop' else 'Gift Box Shop')+m[5]+m[6]
 block=anchor.sub(rename,block)
 for path,label in [('shop','Bespoke Packaging'),('store','Gift Box Shop')]:
  if not any(m[2]==path for m in anchor.finditer(block)):
   other=next(iter(anchor.finditer(block)),None)
   new=f'<a href="/{path}/">{label}</a>'
   if other: block=block[:other.end()]+'\n                '+new+block[other.end():]
   else: block=re.sub(r'(<nav\b[^>]*>)',lambda m:m[0]+'\n                '+new,block,count=1)
 return block
for p in sorted(root.rglob('*.html')):
 if any(x in ('admin','worker','node_modules','.git','backups') for x in p.relative_to(root).parts):continue
 old=p.read_text(); s=re.sub(r'<nav\b[^>]*class=["\'][^"\']*\bsite-navigation\b[^"\']*["\'][^>]*>.*?</nav>',lambda m:links(m[0]),old,flags=re.S)
 def footer(m):
  block=m[0]
  if not anchor.search(block):return block
  return links(block)
 s=re.sub(r'<div\b[^>]*class=["\'][^"\']*\bfooter-links\b[^"\']*["\'][^>]*>.*?</div>',footer,s,flags=re.S)
 if p.name=='404.html':s=re.sub(r'<nav\b[^>]*class="error-page__secondary-actions"[^>]*>.*?</nav>',lambda m:links(m[0]),s,flags=re.S)
 if s!=old:p.write_text(s);print(p.relative_to(root))
