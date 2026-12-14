#!/usr/bin/env python3
"""Check bilingual structure, references, assets and recorded provenance."""
import csv
import hashlib
import json
import re
import subprocess
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
errors=[]
def fail(message): errors.append(message)
def read_tex(path, stack=()):
    path=path.resolve()
    if path in stack:
        fail(f'Recursive input: {path}'); return ''
    if not path.is_relative_to(ROOT) or not path.is_file():
        fail(f'Missing or invalid input: {path}'); return ''
    text=path.read_text()
    def expand(match):
        target=ROOT/match[1]
        if not target.suffix: target=target.with_suffix('.tex')
        return read_tex(target,stack+(path,))
    return re.sub(r'\\input\{([^}]+)\}',expand,text)
manifest=json.loads((ROOT/'evidence/sources.json').read_text())
known={s['path'] for s in manifest['sources']}
groups={s['group'] for s in manifest['sources']}
for source in manifest['sources']:
    path=REPO/source['path']
    if not path.is_file(): fail(f"Missing source: {source['path']}")
    elif hashlib.sha256(path.read_bytes()).hexdigest()!=source['sha256']:
        fail(f"Source changed; review claims and record a new snapshot: {source['path']}")
external=json.loads((ROOT/'evidence/external-references.json').read_text())
external_keys={r['key'] for r in external['references']}
bibkeys=set(re.findall(r'@\w+\{([^,]+),',(ROOT/'shared/references.bib').read_text()))
if bibkeys!=groups|external_keys: fail('Bibliography differs from registered source/reference groups')
editions={};alllabels={}
for lang in ('vi','en'):
    chapters=sorted((ROOT/lang/'chapters').glob('*.tex'))
    appendices=sorted((ROOT/lang/'appendices').glob('*.tex'))
    if len(chapters)!=6 or len(appendices)!=3: fail(f'{lang}: expected six chapters and three appendices')
    editions[lang]={};texts=[]
    for path in chapters+appendices:
        text=read_tex(path);texts.append(text)
        labels=re.findall(r'\\label\{([^}]+)\}',text)
        cites=[key.strip() for match in re.findall(r'\\cite\{([^}]+)\}',text) for key in match.split(',')]
        headings=re.findall(r'\\(chapter|section|subsection)\{',text)
        editions[lang][path.name]=(labels,cites,headings)
        if set(cites)-bibkeys: fail(f'{path.name}: unregistered citation')
        if re.search(r'\\pending\{|\bTODO\b|\bTBD\b|\[INSERT',text): fail(f'{path.name}: writing placeholder')
        for asset in re.findall(r'\\includegraphics(?:\[[^]]*\])?\{([^}]+)\}',text):
            if not (ROOT/asset).is_file(): fail(f'{lang}: missing asset {asset}')
    labels=[label for data in editions[lang].values() for label in data[0]]
    alllabels[lang]=set(labels)
    if len(labels)!=len(set(labels)): fail(f'{lang}: duplicate labels')
    refs=re.findall(r'\\(?:ref|eqref)\{([^}]+)\}','\n'.join(texts))
    if set(refs)-set(labels): fail(f'{lang}: undefined references {set(refs)-set(labels)}')
if editions['vi']!=editions['en']: fail('Bilingual label order, citation order or heading hierarchy differs')
with (ROOT/'evidence/claims.csv').open(newline='') as f: claims=list(csv.DictReader(f))
for claim in claims:
    if claim['source'] not in known: fail(f"{claim['id']}: unregistered evidence source")
    if claim['section'] not in alllabels['en']: fail(f"{claim['id']}: unknown section {claim['section']}")
# Raw historical artifacts are optional for a document-only checkout; verify them where available.
artifacts=json.loads((ROOT/'evidence/experiments.json').read_text())['artifacts']
raw_available=0
for artifact in artifacts:
    p=REPO/artifact['path']
    if p.exists():
        raw_available+=1
        if hashlib.sha256(p.read_bytes()).hexdigest()!=artifact['sha256']: fail(f'Changed raw artifact: {p}')
asset_manifest=ROOT/'evidence/assets.json'
if asset_manifest.exists():
    for asset in json.loads(asset_manifest.read_text())['assets']:
        p=ROOT/asset['path']
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=asset['sha256']:
            fail(f'Changed visual asset; review and update provenance: {p}')
for path in ROOT.rglob('*'):
    if not path.is_file() or 'build' in path.parts or path.suffix=='.png': continue
    try: text=path.read_text()
    except UnicodeDecodeError: continue
    if any(ord(c)<32 and c not in '\n\r\t' for c in text): fail(f'Invalid control character: {path}')
    if any(line.rstrip()!=line for line in text.splitlines()): fail(f'Trailing whitespace: {path}')
head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=REPO,text=True).strip()
if head!=manifest['inspected_revision']: print('NOTE: HEAD differs from inspected revision; file hashes check cited content.')
if errors: raise SystemExit('\n'.join(errors))
print(f'PASS: six paired chapters, three paired appendices, {len(alllabels["en"])} semantic labels, {len(manifest["sources"])} source records, {len(claims)} claim links.')
print(f'Historical raw hashes checked: {raw_available}/{len(artifacts)} available. Structural parity does not certify translation or application correctness.')
