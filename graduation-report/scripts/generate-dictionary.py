#!/usr/bin/env python3
"""Generate the two dictionaries from explicit reviewed types and semantic descriptions.

Types are complete strings, including precision and scale; no comma splitting occurs.
"""
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
data=json.loads((ROOT/'shared/data-dictionary.json').read_text())
for lang in ['vi','en']:
    p=ROOT/lang/'appendices/data-dictionary.tex'
    text=p.read_text();intro=text[:text.index('\\FloatBarrier')]
    tables=[]
    for model in data:
        name=model['model'];display=name.replace('_',r'\_')
        rows='\n'.join(r'\path{'+f['name']+r'} & \texttt{'+f['type']+'} & '+f[lang]+r'\\' for f in model['fields'])
        caption=('Các trường dữ liệu tiêu biểu của ' if lang=='vi' else 'Selected fields of ')+display
        header='Trường & Kiểu & Ý nghĩa' if lang=='vi' else 'Field & Type & Meaning'
        tables.append(r'\FloatBarrier\par\medskip\noindent\begin{minipage}{\textwidth}'+'\n'+r'\section{'+display+r'}\label{dict:'+name+'}\n\n'+r'\centering\small\setstretch{1.15}\captionsetup{hypcap=false}'+'\n'+r'\captionof{table}{'+caption+r'}\label{tab:dict-'+name+'}\n'+r'\begin{tabular}{L{.35\textwidth}L{.20\textwidth}L{.33\textwidth}}'+'\n'+r'\toprule '+header+r'\\\midrule'+'\n'+rows+'\n'+r'\bottomrule\end{tabular}\end{minipage}\par\medskip'+'\n')
    p.write_text(intro+'\n'.join(tables))
print('Generated complete typed bilingual dictionaries.')
