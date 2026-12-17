#!/usr/bin/env python3
"""Reproduce bounded source-size and route-registration statistics, without dependencies."""
import json,re,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
areas={'Guest':'client/src','Property admin':'admin-client','Platform admin':'superadmin-client','Backend':'server'}
tracked=subprocess.check_output(['git','ls-files'],cwd=ROOT,text=True).splitlines()
exclude={'node_modules','.nuxt','.output','dist','__tests__','tests','seeders','infra','scripts'}
rows=[]
for area,base in areas.items():
 files=[ROOT/f for f in tracked if f.startswith(base+'/') and Path(f).suffix in {'.js','.ts','.vue','.scss'} and not set(Path(f).relative_to(base).parts)&exclude and not f.endswith('.d.ts')]
 rows.append({'area':area,'files':len(files),'nonblank_source_lines_including_comments':sum(sum(bool(l.strip()) for l in p.read_text().splitlines()) for p in files if p.exists())})
routes=[ROOT/f for f in tracked if f.startswith('server/') and f.endswith('.routes.js')]
registrations=sum(len(re.findall(r'\.(?:get|post|put|patch|delete|head|options)\s*\(',p.read_text())) for p in routes)
result={'method':'Tracked JS/TS/Vue/SCSS; exclude tests, scripts, seeders, infra, generated output and declaration files. Nonblank lines include comments; route method calls are registrations, not unique mounted URLs.','areas':rows,'backend_feature_modules':len(list((ROOT/'server/modules').iterdir())),'route_files':len(routes),'route_method_registrations':registrations}
print(json.dumps(result,ensure_ascii=False,indent=2))
