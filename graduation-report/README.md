# Trestay graduation project report

Complete Vietnamese and English technical manuscripts, revised on 15 December 2026 from the [writing plan](../docs/reports/planning/trestay-graduation-report-plan.md), [bilingual outline](../docs/reports/planning/trestay-bilingual-outline.md), current source inspection, fresh test execution and checked historical local artifacts.

The cover uses the supplied identity: **Lê Đức Phương**, **20225380**, **Kỹ thuật máy tính**, supervised by **TS. Đỗ Công Thuần**. The report title follows the planning documents. Its exact registered wording and the applicable institution's final submission rules should be checked before submission; the cover email is an explicitly marked example requested by the author and must be replaced before submission.

## Contents

The Vietnamese edition is **113 pages** and the English edition is **109 pages** and contain two cover pages, acknowledgements, Vietnamese and English abstracts, contents, figure/table lists, terminology, six complete chapters, references and three appendices.

1. Introduction: problem, scope, objectives and evaluation questions.
2. Context and requirements: a sourced product comparison, actors, six detailed core use cases, supporting requirements, functional catalog and quality criteria.
3. Foundations: module boundaries, transactions, locks, idempotency, recovery, accounting, load measurement and technology trade-offs.
4. Design and evaluation: architecture, grouped relational diagrams, identity and booking sequences, state machines, search ranking, supporting domains, frontend state, deployment and current test results.
5. Engineering contributions: inventory guards, refund recovery, payout accounting, historical local quantitative results, a generated load chart and evidence-limited VM discussion.
6. Conclusions: answers to the evaluation questions, limitations and prioritized future work.

Appendices document access/API/state contracts, selected fields of fifteen data models, and reproduction/provenance procedures. The 29 non-chart diagrams use native editable draw.io documents with Vietnamese and English tabs; the load-test chart remains PGFPlots. See [the diagram editing guide](shared/diagrams/drawio/README.md). Seven main screens were captured in each language from local fixture accounts on 15 December 2026. Checkout and cancellation are shown before submission; empty settlement screens are explicitly identified.

The Vietnamese academic-language revision of 19 December 2026 addresses 387 of the 389 supplied review items. The two cover-email items await the official address, which the author confirmed is not available yet. See [the item tracker](Trestay-revision-checklist.csv) and [the editorial verification record](evidence/2026-12-19-vietnamese-editorial-review.md). This pass does not introduce new application test or production results.

## Build and review

From this directory:

```sh
make all
make check
```

Or from the repository root:

```sh
make -C graduation-report all
make -C graduation-report check
```

`make all` refreshes stale draw.io exports before building. Use `make diagrams` after editing a `.drawio` file; unchanged checked-in exports need no drawing-tool launch. The exporter requires draw.io Desktop, Python 3, and Poppler (`pdfinfo`, plus `pdftoppm` for previews); on Linux it uses `xvfb-run` when available.

Outputs are `build/vi/Trestay-report-vi.pdf` and `build/en/Trestay-report-en.pdf`. Use `make vi` or `make en` for one edition after shared resources are current. `make resources` regenerates shared numeric macros, six measured-result tables, the bilingual data dictionary and the vector load chart from the sanitized curated JSON. Input paths are relative to this directory; do not add `latexmk -cd`.

Dependencies: XeLaTeX, latexmk, Biber, TeX Gyre fonts, DejaVu Sans Mono, and the packages imported by `shared/latex-config/layout.sty`, including TikZ and PGFPlots. The tested toolchain and visual checks are recorded in [evidence/verification.md](evidence/verification.md). Build artifacts and review renders are ignored.

## Evidence policy

The reviewed application revision and source changes are recorded in `evidence/sources.json`. Earlier source and test snapshots remain under `evidence/history/`; current backend/integration results retain execution dates separately from earlier frontend and historical load results.

- `evidence/sources.json`: source paths, groups, revision and hashes.
- `evidence/claims.csv`: claim-to-source links, evidence class and limits.
- `evidence/experiments.json`: allowlisted historical artifact paths and hashes; no raw payloads or environment secrets.
- `shared/experimental-data/curated/results.json`: sanitized historical and fresh test aggregates.
- `evidence/external-references.json`: verified primary documentation references.
- `evidence/assets.json`: diagram and screenshot provenance.

The consistency checker follows shared inputs, checks labels/citation order/headings in both editions and appendices, verifies source/raw hashes where available, detects missing references/assets and rejects writing placeholders. It does not certify translation quality or application correctness.

## Results and limitations

Current backend unit results: **1,195 passed, 2 skipped**. Guest, property admin and platform admin unit results: **60, 52 and 30 passed**. Isolated integration: **92 passed across 14 suites**, no failures or skips. Twenty selected functional cases map to passing assertions in that run.

Historical local contention, refund and payout verification is kept separate from current runs. Simulator results are not real-provider certification, and a connected-account transfer is not a completed bank payout. Raw P2 VM artifacts were unavailable locally, so no validated quantitative VM capacity chart is asserted. Administrative allotment reduction's booked-only check, incomplete endurance evidence and remaining operational risks are discussed as findings rather than left as writing tasks.

The original planning documents remain unchanged. No production commands, new high-volume experiments or real financial operations were performed for this report.
