.PHONY: all resources diagrams vi en check clean
all: resources diagrams vi en
resources:
	python3 scripts/generate-dictionary.py
	python3 scripts/generate-resources.py
diagrams:
	python3 scripts/export-drawio.py
vi: diagrams
	latexmk -xelatex -interaction=nonstopmode -halt-on-error -file-line-error -outdir=build/vi -jobname=Trestay-report-vi vi/main.tex
en: diagrams
	latexmk -xelatex -interaction=nonstopmode -halt-on-error -file-line-error -outdir=build/en -jobname=Trestay-report-en en/main.tex
check:
	python3 scripts/check-consistency.py
clean:
	latexmk -C -outdir=build/vi -jobname=Trestay-report-vi vi/main.tex
	latexmk -C -outdir=build/en -jobname=Trestay-report-en en/main.tex
