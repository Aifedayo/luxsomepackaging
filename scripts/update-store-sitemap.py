#!/usr/bin/env python3
"""Refresh public product sitemap from production catalogue; run after publishing products."""
import json, urllib.request, urllib.parse, xml.etree.ElementTree as ET
from pathlib import Path
root=Path(__file__).resolve().parents[1]
site='https://www.luxsomepackaging.com'
with urllib.request.urlopen('https://api.luxsomepackaging.com/public/store/products',timeout=30) as response:
    data=json.load(response)
if not data.get('success') or not isinstance(data.get('products'),list):
    raise SystemExit('Catalogue request failed; sitemap unchanged.')
ns='http://www.sitemaps.org/schemas/sitemap/0.9'
ET.register_namespace('',ns)
tree=ET.Element('{'+ns+'}urlset')
urls=[site+'/store/',site+'/store/delivery/',site+'/store/returns/',*[site+'/store/'+k+'/' for k in ('colour','size','style','branding','all')]]
urls += [site+'/store/product/?slug='+urllib.parse.quote(p['slug'],safe='') for p in data['products'] if p.get('status')=='active' and p.get('variants')]
for url in dict.fromkeys(urls):
    ET.SubElement(ET.SubElement(tree,'{'+ns+'}url'),'{'+ns+'}loc').text=url
ET.indent(tree)
path=root/'sitemap-store.xml'
tmp=path.with_suffix('.tmp');ET.ElementTree(tree).write(tmp,encoding='utf-8',xml_declaration=True);tmp.replace(path)
print(f'Updated {path.name}: {len(set(urls))} URLs')
