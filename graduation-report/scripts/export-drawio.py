#!/usr/bin/env python3
"""Export the editable bilingual draw.io sources as cropped vector PDF assets.

Canonical inputs are shared/diagrams/drawio/*.drawio. This command never rewrites
those files. It batches the native single-page exports by language, retaining
editable diagram metadata. The receipt detects stale or missing assets.
"""
import argparse
import hashlib
import json
import shutil
import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT/'shared/diagrams/drawio'
EXPORTS = ROOT/'shared/diagrams/exports'
RECEIPT = SOURCES/'exports.json'
BUILD = ROOT/'build/drawio'

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--force',action='store_true',help='Re-export every source, even if fingerprints match')
    parser.add_argument('--previews',action='store_true',help='Render the PDF exports into ignored PNG review files')
    args=parser.parse_args()
    index=json.loads((SOURCES/'index.json').read_text())['diagrams']
    fingerprints={d['source']:digest(SOURCES/d['source']) for d in index}
    previous=json.loads(RECEIPT.read_text()) if RECEIPT.exists() else {}
    current=(previous.get('format_version')==2 and previous.get('source_sha256')==fingerprints and all((ROOT/e['path']).is_file() and digest(ROOT/e['path'])==e['sha256'] for e in previous.get('exports',[])) and len(previous.get('exports',[]))==2*len(index))
    if args.force or not current:
        binary=shutil.which('drawio') or shutil.which('draw.io')
        if not binary:
            raise SystemExit('draw.io Desktop CLI is required to refresh diagram exports; existing checked-in PDFs remain usable.')
        info=Path('/usr/bin/pdfinfo') if Path('/usr/bin/pdfinfo').is_file() else Path(shutil.which('pdfinfo') or '')
        BUILD.mkdir(parents=True,exist_ok=True)
        sources=[]
        for item in index:
            doc=ET.parse(SOURCES/item['source']).getroot()
            ids={p.get('id') for p in doc.findall('diagram')}
            if ids!={item['id']+'-vi',item['id']+'-en'}:
                raise SystemExit(f'Invalid bilingual page IDs in {item["source"]}')
            # Page order is validated explicitly to keep native --page-index reliable.
            if [p.get('id') for p in doc.findall('diagram')]!=[item['id']+'-vi',item['id']+'-en']:
                raise SystemExit(f'Keep the Vietnamese tab first and English tab second: {item["source"]}')
            sources.append(str(SOURCES/item['source']))
        staged=[]
        for page_number,lang in enumerate(('vi','en'),1):
            folder=BUILD/'native'/lang;folder.mkdir(parents=True,exist_ok=True)
            for item in index:
                (folder/(item['id']+'.pdf')).unlink(missing_ok=True)
            command=[binary,'--export','--format','pdf','--crop','--embed-diagram','--border','12','--page-index',str(page_number),'--disable-update','--output',str(folder)]+sources+['--disable-gpu','--user-data-dir='+str(BUILD/'profile')]
            if shutil.which('xvfb-run'):
                command=['xvfb-run','-a']+command
            print(f'Exporting {len(index)} native {lang.upper()} vector PDFs with {binary}',flush=True)
            result=subprocess.run(command,capture_output=True,text=True,timeout=240)
            (BUILD/('native-export-'+lang+'.log')).write_text(result.stdout+'\n'+result.stderr)
            if result.returncode:
                raise SystemExit(f'Native draw.io export failed; see build/drawio/native-export-{lang}.log')
            for item in index:
                source=folder/(item['id']+'.pdf')
                if not source.is_file():
                    raise SystemExit(f'Missing native PDF: {item["id"]}/{lang}')
                result=subprocess.run([str(info),str(source)],capture_output=True,text=True,check=True)
                if not re.search(r'^Pages:\s+1$',result.stdout,re.M):
                    raise SystemExit(f'Expected one native language page: {source.name}/{lang}')
                staged.append((item['id'],lang,source))
        exports=[]
        for name,lang,source in staged:
            target=EXPORTS/lang/(name+'.pdf');target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(source,target)
            exports.append({'diagram':name,'language':lang,'path':str(target.relative_to(ROOT)),'sha256':digest(target)})
        receipt={'format_version':2,'method':'Native draw.io cropped, single-page PDF export with editable diagram metadata','source_sha256':fingerprints,'exports':exports}
        RECEIPT.write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n')
        print(f'Wrote {len(exports)} vector PDF assets and the export receipt.',flush=True)
    else:
        print(f'draw.io exports current: {len(index)} editable diagrams, {2*len(index)} vector PDFs.')
    if args.previews:
        renderer=Path('/usr/bin/pdftoppm') if Path('/usr/bin/pdftoppm').is_file() else Path(shutil.which('pdftoppm') or '')
        for item in index:
            for lang in item['languages']:
                target=BUILD/'previews'/lang/item['id'];target.parent.mkdir(parents=True,exist_ok=True)
                subprocess.run([str(renderer),'-scale-to','1400','-png','-singlefile',str(EXPORTS/lang/(item['id']+'.pdf')),str(target)],check=True,capture_output=True)
        print('Rendered PDF previews under build/drawio/previews/.')

if __name__=='__main__':
    main()
