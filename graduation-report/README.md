# Trestay graduation project report

Complete Vietnamese and English technical manuscripts, prepared on 14 December 2026 from the [writing plan](../docs/reports/planning/trestay-graduation-report-plan.md), [bilingual outline](../docs/reports/planning/trestay-bilingual-outline.md), current source inspection, fresh test execution and checked historical local artifacts.

The cover uses the supplied identity: **Lê Đức Phương**, **20225380**, **Kỹ thuật máy tính**, supervised by **TS. Đỗ Công Thuần**. The report title follows the planning documents. Its exact registered wording and the applicable institution's final submission rules should be checked before submission; no identity fields or technical writing placeholders remain.

## Contents

Both editions contain two cover pages, acknowledgements, Vietnamese and English abstracts, contents, figure/table lists, terminology, six complete chapters, references and three appendices.

1. Introduction: problem, scope, objectives and evaluation questions.
2. Context and requirements: a sourced product comparison, actors, six detailed core use cases, supporting requirements, functional catalog and quality criteria.
3. Foundations: module boundaries, transactions, locks, idempotency, recovery, accounting, load measurement and technology trade-offs.
4. Design and evaluation: architecture, grouped relational diagrams, identity and booking sequences, state machines, search ranking, supporting domains, frontend state, deployment and current test results.
5. Engineering contributions: inventory guards, refund recovery, payout accounting, historical local quantitative results, a generated load chart and evidence-limited VM discussion.
6. Conclusions: answers to the evaluation questions, limitations and prioritized future work.

Appendices document access/API/state contracts, selected fields of fifteen data models, and reproduction/provenance procedures. Figures use shared editable TikZ sources with bilingual labels. The guest screenshot was captured from the local seeded application on 14 December 2026, without altering its missing-image states.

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

Outputs are `build/vi/Trestay-report-vi.pdf` and `build/en/Trestay-report-en.pdf`. Use `make vi` or `make en` for one edition after shared resources are current. `make resources` regenerates shared numeric macros, six measured-result tables and the vector load chart from the sanitized curated JSON. Input paths are relative to this directory; do not add `latexmk -cd`.

Dependencies: XeLaTeX, latexmk, Biber, TeX Gyre fonts, DejaVu Sans Mono, and the packages imported by `shared/latex-config/layout.sty`, including TikZ and PGFPlots. The tested toolchain and visual checks are recorded in [evidence/verification.md](evidence/verification.md). Build artifacts and review renders are ignored.

## Evidence policy

The inspected/tested application revision is `dcd6d1a0f057975cfa1a774790d7d74ca08abb55`. HEAD advanced to a seeder-image commit during authoring; cited source hashes still match the inspected contents. Tests remain attributed to their original revision.

- `evidence/sources.json`: source paths, groups, revision and hashes.
- `evidence/claims.csv`: claim-to-source links, evidence class and limits.
- `evidence/experiments.json`: allowlisted historical artifact paths and hashes; no raw payloads or environment secrets.
- `shared/experimental-data/curated/results.json`: sanitized historical and fresh test aggregates.
- `evidence/external-references.json`: verified primary documentation references.
- `evidence/assets.json`: diagram and screenshot provenance.

The consistency checker follows shared inputs, checks labels/citation order/headings in both editions and appendices, verifies source/raw hashes where available, detects missing references/assets and rejects writing placeholders. It does not certify translation quality or application correctness.

## Results and limitations

Current backend unit results: **1,183 passed, 2 skipped**. Guest, property admin and platform admin unit results: **60, 52 and 30 passed**. Isolated integration: **73 passed, 16 failed**, all failures in the cancellation/refund suite because its inventory mock omits the current after-commit publisher. The real module exports that function. These failures are disclosed in the report; application code and tests were not modified to make the report pass.

Historical local contention, refund and payout verification is kept separate from current runs. Simulator results are not real-provider certification, and a connected-account transfer is not a completed bank payout. Raw P2 VM artifacts were unavailable locally, so no validated quantitative VM capacity chart is asserted. Administrative allotment reduction's booked-only check, incomplete endurance evidence and remaining operational risks are discussed as findings rather than left as writing tasks.

The original planning documents remain unchanged. No production commands, new high-volume experiments or real financial operations were performed for this report.
