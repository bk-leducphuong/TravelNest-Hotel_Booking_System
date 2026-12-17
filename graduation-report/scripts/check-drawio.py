#!/usr/bin/env python3
"""Check editable diagram topology, bilingual parity and export freshness."""
import hashlib
import html
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
BASE=ROOT/'shared/diagrams/drawio'

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def plain(value):
    value=html.unescape(re.sub(r'<[^>]+>', ' ',value or ''))
    return ' '.join(re.sub(r'(?<=_)\s+(?=[A-Za-z])','',value).split())

def main():
    index=json.loads((BASE/'index.json').read_text())['diagrams']
    receipt=json.loads((BASE/'exports.json').read_text())
    errors=[]
    if {p.name for p in BASE.glob('*.drawio')}!={item['source'] for item in index}:
        errors.append('Editable draw.io file list differs from the report diagram index')
    total=0
    for item in index:
        path=BASE/item['source']
        if receipt['source_sha256'].get(item['source'])!=digest(path):
            errors.append(f'{path.name}: vector exports are stale; run make diagrams')
        old=(BASE/item['legacy_source']).resolve()
        if digest(old)!=item['legacy_sha256']:
            errors.append(f'{path.name}: archived conversion source changed')
        pages=ET.parse(path).getroot().findall('diagram')
        if len(pages)!=2:
            errors.append(f'{path.name}: expected Vietnamese and English editable pages')
        signatures=[]
        for lang in item['languages']:
            matches=[p for p in pages if p.get('id')==item['id']+'-'+lang]
            if len(matches)!=1:
                errors.append(f'{path.name}: missing {lang} page');continue
            cells=matches[0].findall('./mxGraphModel/root/mxCell');by_id={c.get('id'):c for c in cells}
            if len(by_id)!=len(cells) or not {'0','1'}<=by_id.keys():
                errors.append(f'{path.name}/{lang}: duplicate IDs or invalid graph roots')
            for c in cells:
                if 'image=' in c.get('style','') or 'data:image' in c.get('value',''):
                    errors.append(f'{path.name}/{lang}: raster content in an editable graph')
                if c.get('parent') and c.get('parent') not in by_id:
                    errors.append(f'{path.name}/{lang}: dangling parent')
                if c.get('edge')=='1':
                    if c.get('source') not in by_id or c.get('target') not in by_id:
                        errors.append(f'{path.name}/{lang}: dangling edge')
                    g=c.find('mxGeometry')
                    if g is None or g.get('relative')!='1':
                        errors.append(f'{path.name}/{lang}: edge lacks relative geometry')
            edges=[c for c in cells if c.get('edge')=='1']
            if [(c.get('source'),c.get('target')) for c in edges]!=[(e['from'],e['to']) for e in item['semantic_edges']]:
                errors.append(f'{path.name}/{lang}: converted relationships differ from the source')
            for n in item['semantic_nodes']:
                c=by_id.get(n['id'])
                if c is None:
                    errors.append(f'{path.name}/{lang}: missing semantic node {n["id"]}');continue
                text=c.get('value','')
                if item['type']=='class':
                    text+=' '+by_id[n['id']+'-attributes'].get('value','')
                if plain(text)!=plain(n[lang]):
                    errors.append(f'{path.name}/{lang}: changed node label {n["id"]}')
            for edge,expected in zip(edges,item['semantic_edges']):
                if plain(edge.get('value'))!=plain(expected[lang]):
                    errors.append(f'{path.name}/{lang}: changed relationship label')
            signatures.append([(c.get('id'),c.get('parent'),c.get('source'),c.get('target'),c.get('style'),ET.tostring(c.find('mxGeometry'),encoding='unicode') if c.find('mxGeometry') is not None else '') for c in cells])
        if len(signatures)==2 and signatures[0]!=signatures[1]:
            errors.append(f'{path.name}: bilingual geometry or topology differs')
        total+=len(item['semantic_edges'])
    exports=receipt['exports']
    if len(exports)!=2*len(index):
        errors.append('Incomplete bilingual vector PDF exports')
    for export in exports:
        path=ROOT/export['path']
        if not path.is_file() or digest(path)!=export['sha256']:
            errors.append(f'Missing or changed vector export: {export["path"]}')
    if errors:
        raise SystemExit('\n'.join(errors))
    print(f'PASS: {len(index)} editable bilingual draw.io diagrams, {len(exports)} current vector PDFs, {total} preserved relationships; no raster diagram payloads.')

if __name__=='__main__':
    main()
