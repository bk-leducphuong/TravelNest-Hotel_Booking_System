# Trestay graduation report analysis and writing plan

Prepared for review on 9 December 2026. This is the initial analysis and planning deliverable, not a report draft or an approved LaTeX implementation.

Trestay has a defensible graduation-project narrative around maintaining booking and financial consistency while operating a resource-constrained hotel booking platform. The recommended report has six chapters, follows the supplied application-project template's organization, and maintains Vietnamese and English editions from shared evidence and resources. The most substantial technical discussion should concern inventory contention, retry-safe financial workflows, and experimentally observed scaling limits.

The companion [evidence inventory](trestay-evidence-inventory.md) identifies implementation and experimental sources. The [bilingual outline](trestay-bilingual-outline.md) proposes chapter, section, and subsection titles and their evidence requirements.

## 1 Scope and evidence boundaries

The source snapshot inspected was commit `20661654f4e79bbe83ba213fd2c57c53b9d57e6d`. The working tree already contained a modification to `loadtest/scripts/check-traffic-spread.mjs`; it was left untouched. Findings describe the inspected working tree, while historical experiments retain their own revisions, images, dates, and environment limitations.

The review covered the three frontends, API and worker composition roots, module interfaces and selected critical use cases, inventory SQL guards, authentication and authorization, search ranking, financial recovery and accounting, migrations and models, deployment manifests, monitoring configuration, CI, test sources, recorded experiments, and selected local verification artifacts. It is a planning review of representative critical paths, not an exhaustive code audit or a live production assessment. No application tests, load experiments, external financial operations, database changes, or production commands were run. A read-only architecture check was run successfully.

Use **Trestay** in report prose, titles, captions, and metadata. Preserve existing technical identifiers such as workspace names, source paths, image references, and historical run IDs verbatim when needed for traceability. Do not rename application code as part of report work.

## 2 Reference samples and template assessment

### 2.1 Materials inspected

All paths below are relative to `.local/sample-graduation-project-reports/`.

| Material | Observed structure and useful lessons |
| --- | --- |
| `20225217_NguyenXuanNhan_20252_v2.pdf` | 101 PDF pages; real-time collaborative drawing board. Separates requirements, technology foundations, architecture and implementation, testing, deployment, and notable contributions. Useful for explaining realtime collaboration and focused engineering decisions. |
| `20225300_nguyentungduong_20252_.5.74m.pdf` | 104 PDF pages; clothing commerce application. Uses requirements and use-case specifications, module design, payment flow, testing, and a dedicated contributions chapter. Useful for organizing transactional business workflows. |
| `20225394_nguyenvanthai_20252_.7.09m.pdf` | 90 PDF pages; sports venue management and booking. Covers reservation, financial settlement, database design, and notable solutions. Closest domain analogy, but its recommendation and payment features are not evidence about Trestay. |
| `SOICT_DATN_Application_VIE_Template/` | Editable Vietnamese application-project template with cover and inner cover, acknowledgements, Vietnamese and English abstracts, contents, figure/table lists, abbreviations, terminology, six chapters, references, and appendices. |

PDF page counts include preliminary and appendix pages; they are not university length requirements. Covers, selected contents/figure-list pages, and a technical design page were rendered and visually inspected. The extracted contents and template source were also reviewed. The covers share a restrained A4 layout with project title, student identity, training program, supervisor, department/school, and place/date. They differ in some typography and spacing; none is automatically the authoritative current specification.

### 2.2 Formatting baseline and academic style

The supplied `DoAn.tex` specifies A4, two-sided layout, 13 pt text through `scrextend`, top/bottom margins of 2 cm, left 3.5 cm, right 2.5 cm, one-and-a-half spacing, 6 pt paragraph spacing, and 15 pt first-line indentation. It uses a Times-oriented package, chapter-based figure numbering, and IEEE bibliography style. Its preliminary pages change numbering conventions, so the final implementation should reproduce an approved pagination example rather than simplify this accidentally.

The template advises connected academic prose, an introduction and closing synthesis in each chapter, and explicit explanation and cross-reference for every figure, table, equation, and cited work. Its contributions chapter asks for problem, solution, and results for each contribution and warns against repeating detailed explanations from earlier chapters. These are good organizing principles for both editions. Planning tables and lists here are authoring aids; the final report should not read like a checklist.

The local template suggests 3–6 pages for Chapter 1, 9–11 for Chapter 2, at most 10 for Chapter 3, and at least 5 for a separate contributions chapter. Treat these as supplied-template guidance pending confirmation, not independently verified current institutional limits. Aim provisionally for roughly 65–85 main-text pages, adjusted to the supervisor's instructions; this is an editorial budget, not a requirement inferred from sample lengths.

### 2.3 Verified institutional source and unresolved requirements

SoICT's official [template and binding page](https://soict.hust.edu.vn/trang-chu/template-va-quy-cach-dong-quyen-do-an-tot-nghiep) provides an institutional starting point. Its linked destination, `https://soict.hust.edu.vn/template_datn`, could not be retrieved with the browsing tool during this review. Consequently, the supplied local template has not been verified as the latest applicable version.

Before fixing the submission format, obtain the currently applicable program/semester template and confirm the required submission language, cover wording, exact degree/program title, supervisor information, signature requirements, binding instructions, and any declaration or task-assignment pages. The earlier repository report contains personal and academic metadata, but these should not be silently reused for a graduation submission.

The local template also needs a dependency review: `DoAn.tex` includes `lstlisting`, but `lstlisting.tex` is absent from the supplied directory. Its appendix uses an `outline` environment without an obvious corresponding package in the main preamble. These are source-level concerns; a template build was not attempted. Retain the samples as references and resolve template dependencies deliberately when implementation is approved.

## 3 Current system and corrections to historical material

| Area | Current evidence-based interpretation |
| --- | --- |
| Architecture | Node/Express modular monolith with 15 domain directories, shared MySQL, public module interfaces, a thin admin BFF, and a separately deployed BullMQ worker using the same backend codebase. Module count is a source-tree observation, not a microservice count. |
| Frontends | Vue 3/Vite guest application and two Nuxt 4/Pinia consoles for property administration and platform administration. The property console explicitly sets `ssr: false`; describe its SPA deployment rather than assuming Nuxt means SSR. |
| Identity | Keycloak bearer authentication, JWT verification, local identity resolution, global permissions, and hotel membership permissions. The checked API composition does not install the session/Passport stack described in older material. |
| Booking | Temporary holds, guarded inventory updates, transactional hold-to-booking conversion, idempotency keys, price fingerprints, policy snapshots, expiry jobs, and prepaid/pay-at-property paths. |
| Financial lifecycle | Signed Stripe webhooks, durable event receipt handling, refund obligations and recovery, balanced ledger entries, connected-account transfers, payout items, retry and reconciliation paths. A recorded transfer to a connected account is distinct from a completed bank payout. |
| Search and discovery | MySQL search snapshots plus nightly room inventory, batched offer evaluation, promotions, deterministic relevance ranking, autocomplete, recent searches, and analytics-backed trending. This is heuristic ranking and discovery; no learned personalized recommender was established by the inspected path. |
| Supporting domains | Reviews/moderation, promotions, onboarding, conversations, durable notifications, media processing, analytics, and superadmin operations. Describe their implemented scope without letting a feature catalogue dominate the report. |
| Deployment | Repository manifests describe k3s, Argo CD, MySQL/Redis/Keycloak, Cloudflare ingress, R2 storage, and Grafana Cloud telemetry. They establish desired configuration, not current live deployment health. |

The earlier `docs/reports/main.tex` is a Project III report, names the former project, and includes historical Go/NATS/Elasticsearch material. Current Node analytics/media implementations, the event transport, package dependencies, and `wiki/Go-Microservices.md` show why those should not be copied into the current architecture. The VM experiments are historical deployments and can still include retired components; that is a validity limitation, not a reason to rewrite their recorded environment.

Documentation also conflicts internally. For example, `wiki/Architecture.md` still mentions Passport and an outside-cluster tunnel, while authentication code uses Keycloak and `deploy/k8s/environments/prod/applicationset.yaml` includes the in-cluster cloudflared deployment. Use current code/manifests for the source-level description and verify live placement separately if claiming operational state. Some existing diagrams still mention sessions or obsolete financial transitions; every reused figure needs a semantic review.

The root package currently requires Node >=20 and Yarn >=4 and pins Yarn 4.13.0, despite older instructions saying Node >=18/Yarn >=1.22. Backend CI tests Node 22 and 24. Cite the inspected manifests for reproducibility; do not silently modernize historical experimental runtimes.

## 4 Proposed engineering contributions

These are project-level engineering contributions, not claims of new algorithms or research novelty. Confirm individual authorship and any reused work before writing contribution statements.

| Priority | Contribution | Engineering argument and trade-off | Evidence boundary |
| --- | --- | --- | --- |
| Primary | Preventing overselling under concurrent checkout | Move the capacity guard into the SQL update and commit all nights atomically; use a stable room order. Compare with the earlier read-then-write race and discuss contention, rollback, and DB dependence. | Implementation, real-MySQL integration test source, and six historical local contention verification artifacts. Tested cases do not prove absence of every possible race. |
| Primary | Recoverable booking and refund workflows | Separate durable obligations from external effects; use keys, receipt claims, leases, backoff, reconciliation, and manual attention states. Explain why a lost response does not imply a failed provider operation. | Code and small simulator-backed financial cases. Do not promise unconditional exactly-once delivery or treat simulator behavior as provider certification. |
| Primary | Consistent owner settlement and accounting | Balance posting groups, preserve original fee allocation, reserve refund liabilities, lock hotel payable balances, and prevent duplicate booking allocations. | Code and one local payout component verification. Admin HTTP, bank settlement, and large-scale payout reliability remain separate claims. |
| Primary | Evidence-driven scaling analysis | Compare vertical CPU, replica count, aggregate pool connections, shared database resources, and recovery state using endpoint latency plus server telemetry. Report mixed runs, invalid runs, and offered/achieved rates. | December 8 report describes repeated VM confirmation; raw VM artifacts must be retrieved and reconciled before final numerical claims. |
| Secondary | Simplifying deployment through bounded modules | Discuss keeping transactional contexts together and returning analytics/media to Node, trading independent scaling for simpler operation and fewer distributed failure modes. | Current code and historical documentation; not a measured before/after cost or reliability improvement. |
| Secondary | Search with consistent stay offers | Use denormalized candidates and batched inventory eligibility for a complete stay; keep explicit ranking rules and stable tie-breaking. | Implemented and covered by test sources; no relevance study or measured comparison with Elasticsearch was established. |

Candidate evaluation questions are: (RQ1) do concurrent requests preserve inventory and booking uniqueness in the tested cases; (RQ2) do retries and interruptions converge on consistent refund/payout records and accounting; and (RQ3) how do API shape, pool size, and shared MySQL resources affect sustained browsing load in the dedicated lab? These questions organize evaluation without suggesting a user study was conducted.

Alternative solutions may be discussed as retrospective analysis. Do not state that an alternative was actually prototyped or benchmarked unless a dated design record or experiment supports that history.

## 5 Experimental evidence assessment

### 5.1 Numerical claims with locally inspectable artifacts

The six `contention-all-local-*` verification files were read and contain 11, 11, 13, 10, 11, and 15 checks respectively, all marked successful. The last-room case records one accepted hold and nine sold-out responses; limited-stock records five accepted and fifteen sold-out responses. These are historical local results, not fresh executions on the current commit.

The refund run `refund-20261207T154951Z` has 20 successful verification checks and no unresolved items. Its verdict marks performance/correctness as passing and environment/evidence as inconclusive. The payout directory `payout-case-20261207` has 17 successful verification checks; it is a one-booking component exercise, not an HTTP capacity result. Payout verification's internal `runId` identifies its fixture, so preserve both fixture ID and directory ID in provenance.

The financial report's later focused-case table adds duplicate, lost-response, decline, reordering, and interruption scenarios, but its older limitations still say some of those cases were not covered by the base run. Keep the base run and additional case runs separate. Do not merge them into one larger experiment or infer a shared environment record.

### 5.2 Historical VM scaling findings requiring artifact recovery

`loadtest/reports/2026-12-08-p2-vm-discovery.md` reports the following confirmation outcomes for its own workload and image:

| API shape | Reported repeated passing point | Reported higher-rate outcome |
| --- | --- | --- |
| A, 1 replica x 1 CPU | 90 requests/s, three 10-minute runs | 120 requests/s non-passing |
| B, 1 replica x 2 CPU | 140 requests/s, three 10-minute runs | 160 requests/s non-passing |
| C, 2 replicas x 1 CPU | 160 requests/s, three 10-minute runs | 180 mixed, two passes of three; 200 non-passing |
| D, 4 replicas x 1 CPU | 120 requests/s, three 10-minute runs | 160 mixed, one pass of three |

These are reported tested points, not production capacities, precise maxima, or fresh results. The P2 raw directories were not found under the local `loadtest/results/`. The older December 4 report is a separate experiment; do not mix its A=30 and D=160 observations with the December 8 confirmations.

The December 8 report itself needs reconciliation. Its MySQL 2-CPU summary implies three sustained executions, but the detailed table records 1,060 dropped iterations in the first run and zero in only the next two. The first run's cold-cache explanation is plausible but should remain a hypothesis unless a predeclared exclusion rule supports it. Likewise, statements assigning a single causal bottleneck from pool/event-loop metrics should be phrased as interpretations, not proofs. Replica count also changes aggregate connection pools and memory, so the comparison does not isolate event-loop parallelism alone.

The report records stale worker schema, a notification retry storm, fresh state per block rather than per run, and invalid/mislabeled runs. Preserve those threats to validity. Financial results on the stale VM base must not be inferred from unrelated successful local financial runs.

### 5.3 Reliability and test evidence

The December 8 P7 report describes a 10-minute local soak, a spike, and an intentional API interruption. Its local raw verdicts confirm that the short soak remains overall inconclusive without environment capture and that interruption failed performance thresholds. A reported recovery criterion requiring three clean windows is a measurement definition, not the duration of user-visible downtime. Ten minutes cannot support a multi-hour endurance claim.

Test sources span Jest, Testcontainers, Vitest, and Playwright, including concurrency/security, frontend flows, refunds, payouts, notifications, and search. Backend CI currently allows unit/coverage failures through `continue-on-error`; integration execution is commented out. Therefore neither test-file counts nor a successful image pipeline establishes that all tests passed. Current coverage percentages and current full-suite pass rates remain unknown.

## 6 Missing evidence and work to resolve it

| Priority | Gap | Smallest useful resolution |
| --- | --- | --- |
| Before template implementation | Applicable university template and student/program metadata | Confirm authoritative template revision, submission language, official title, supervisor, program/degree, semester/date, and required preliminary pages. |
| Before presenting contributions | Authorship and decision history | Establish which components were personally designed, which were reused, and whether alternatives were tried or only considered retrospectively. |
| Before numerical evaluation text | Historical VM artifacts and report inconsistencies | Recover manifests, image/config revisions, summaries, environment, telemetry, verdicts, and exclusion logs; verify every table row against raw data. |
| Before current-system performance claims | Historical image differs from current code | Either keep evaluation explicitly historical or rerun a frozen current build in a disposable, migrated, healthy lab. Never imply old measurements characterize a new implementation automatically. |
| Before correctness conclusion | Current focused/full test results | Run selected pure tests first, then isolated DB/concurrency suites; record revision, commands, failures, and limitations. Resolve or disclose known CI debt. |
| Before reliability conclusion | Long soak and recovery evidence | Capture environment and aligned telemetry; predeclare warm-up, recovery, and exclusion rules; execute an actual endurance window if claiming endurance. |
| Before payout reliability claims | Only one component payout case | Add isolated lost-response, overlapping-generation, balance/refund race, stale-processing, and admin HTTP checks as required by the chosen claim. |
| Before search quality claims | No labeled relevance study | Keep ranking descriptive, or define a small labeled query set and assess an explicit relevance metric/baseline. Do not invent training data or personalization. |
| Before requirements chapter | No verified current stakeholder survey or competitor assessment | Reconstruct implemented requirements explicitly from code; conduct a real survey only if needed. Obtain dated primary-source competitor evidence for a modest comparison. |
| Before deployment evaluation | Desired manifests are not live health, HA, backup, or restore evidence | Collect dated read-only operational evidence if needed; separately design an isolated restore exercise. Single-node deployment remains a failure domain. |
| Before bibliography | Unverified academic reference metadata | Verify books/papers and documentation actually used; record authors, title, year, DOI/URL and access date as appropriate. No placeholder references represented as real citations. |
| Before figures | Existing diagrams are inconsistent with code | Rebuild current architecture, critical sequences, state machines, and grouped ERDs from evidence; review existing diagrams before reuse. |

Do not run production mutations or paid/high-volume experiments as an incidental part of writing. Such work needs its own explicit scope and approval under the repository rules. Reading secret files is unnecessary for the analysis or figures.

## 7 Proposed bilingual LaTeX organization

The following is a proposal. No report scaffold has been created.

```text
graduation-report/
  AGENTS.md
  README.md
  writing-plan.md
  Makefile
  latexmkrc
  .gitignore
  vi/
    main.tex
    frontmatter/
    chapters/01-introduction.tex ... 06-conclusion.tex
    appendices/
  en/
    main.tex
    frontmatter/
    chapters/01-introduction.tex ... 06-conclusion.tex
    appendices/
  shared/
    metadata.tex
    references.bib
    latex-config/layout.sty
    latex-config/language-vi.sty
    latex-config/language-en.sty
    terminology.csv
    figures/common/
    figures/vi/
    figures/en/
    diagrams/source/
    experimental-data/raw-manifests/
    experimental-data/curated/
    experimental-data/generated/
  evidence/
    claims.csv
    experiments.csv
    sections.yaml
    decisions.md
    formatting-provenance.md
  scripts/
    generate-results.py
    check-consistency.py
  build/
    vi/Trestay-report-vi.pdf
    en/Trestay-report-en.pdf
```

Track source and small sanitized evidence records. Ignore normal build artifacts. Keep large/raw sensitive experimental outputs in an appropriate archive with checksums and retention rules, linked by manifest; never copy arbitrary run directories or environment files into the report. The `raw-manifests` directory contains sanitized provenance, not secrets.

Use one diagram source and shared topology/data. Neutral labels can share one export; figures with substantial prose should have generated Vietnamese/English labels or locale-specific exports from the same source. Share datasets and plotting code; generate localized captions, axes, decimal formatting, and table headers. Two natural-language chapters remain independently editable with the same conceptual structure.

## 8 Compilation workflow proposal

Recommend XeLaTeX for both editions, `fontspec` for Unicode fonts, language-specific Babel configuration, and `latexmk` for rebuilding references and bibliography. `fontspec` supports XeLaTeX/LuaLaTeX and OpenType fonts; `latexmk` orchestrates the required build sequence. See [fontspec](https://ctan.org/pkg/fontspec) and [latexmk](https://ctan.org/pkg/latexmk). Do not combine a Unicode-font preamble blindly with the old `vietnam`/`vntex` font setup.

Use a shared layout preserving the approved cover/margins/type size; set 13 pt explicitly rather than trusting the standard `report` class option alone. TeX Gyre Termes is available locally as a reproducible Times-like option, but is not automatically equivalent to an institutional requirement for Times New Roman. Verify the required face and font license before choosing it.

For bibliography, prefer `biblatex` with Biber and IEEE style after confirming the template permits that backend. Biber provides Unicode processing useful for Vietnamese references; the visual citation style must remain consistent with the approved template. See [BibLaTeX](https://ctan.org/pkg/biblatex). If exact template compatibility requires BibTeX/pdfLaTeX, retain that supported workflow until a layout-equivalent Unicode adaptation is reviewed.

Proposed commands from the future `graduation-report/` directory:

```bash
latexmk -xelatex -interaction=nonstopmode -halt-on-error -file-line-error \
  -outdir=build/vi -jobname=Trestay-report-vi vi/main.tex
latexmk -xelatex -interaction=nonstopmode -halt-on-error -file-line-error \
  -outdir=build/en -jobname=Trestay-report-en en/main.tex
```

These commands assume future inputs use paths relative to `graduation-report/`, including bibliography and figures. Do not mix root-relative paths with a `latexmk -cd` invocation without adjusting the path convention. Each edition needs its own output directory and job name to prevent auxiliary-file collisions.

The machine currently has XeTeX from TeX Live 2022/dev/Debian, latexmk 4.76, Biber 2.17, and the inspected `fontspec`, Vietnamese Babel, `biblatex`, IEEE style, and `scrextend` packages. This confirms prerequisites, not a successful report build. Start implementation with a temporary typography/bibliography smoke document, inspect Vietnamese diacritics and all fonts, and then build the approved skeleton. Pin a tested TeX environment for CI; do not select a new package version merely because it is the latest.

The later report CI should build both editions on report/resource changes, validate evidence and locale parity, fail on unresolved references/citations or missing assets, and publish the two PDFs as build artifacts. Review overfull boxes and missing glyphs and render representative pages after layout changes. Pre-export diagrams to PDF/PNG; avoid mandatory shell escape during the ordinary LaTeX build.

## 9 Maintaining one technical truth across two editions

Assign stable semantic IDs to claims, requirements, sections, figures, tables, experiments, and bibliography entries. Record each claim's source path/symbol/revision, implementation status, evidence type, limitation, and affected sections. Report prose is not the canonical storage location for experimental numbers.

For every experiment, store the source revision and dirty state, image digest, environment/configuration hashes, fixture version and size, generator version and placement, workload/threshold version, cache state, repetitions, offered/achieved rates, dropped iterations, verdict dimensions, exclusions, and artifacts/checksums. Generate shared result macros and localized tables from curated data. Neither edition should contain independently typed copies of measured results.

Use a terminology file with Vietnamese term, English term, abbreviation, definition, and allowed usage. Initial pairs include `giữ phòng tạm thời / temporary room hold`, `tồn phòng theo ngày / daily room inventory`, `tính lũy đẳng / idempotency`, `đối soát / reconciliation`, `sổ cái / ledger`, and `đơn khối mô-đun / modular monolith`. Distinguish refund, connected-account transfer, and bank payout throughout.

Draft a section in the language that best supports the author's reasoning, stabilize its claims and references, and write its counterpart naturally. Mark both stale when shared evidence changes. A future parity check should compare semantic section/asset IDs, citation keys and intended citation order, experiment references, and generated values. Citation numbers and page numbers should be generated rather than manually synchronized. Preserve conceptual equivalence without requiring sentence-by-sentence translation or equal page counts. A bilingual reviewer should compare explanations, conditions, and uncertainty, not just headings.

## 10 Phased writing implementation plan

The phases are ordered by dependencies rather than promised calendar dates. Review the concrete plan and outline before Phase 1.

| Phase | Work and outputs | Exit criterion |
| --- | --- | --- |
| 0 Review this proposal | Agree on chapter structure, main contributions, historical/current evaluation scope, university template, and required student metadata. | Scope and formatting decisions recorded; unknowns have owners. |
| 1 Establish the report build | Create only the approved bilingual scaffold, shared layout/metadata/bibliography, build commands, terminology, and minimal CI. | Both minimal PDFs build from a clean environment; cover, 13 pt text, diacritics, lists, captions, pagination, and bibliography visually reviewed. |
| 2 Freeze evidence | Build claims/experiment registers, retrieve historical artifacts, reconcile report contradictions, document revisions, authorship, and exclusions. | Every planned technical/numerical claim has a source and permissible scope; unverified claims are withheld. |
| 3 Specify requirements and design | Create requirement-to-test mapping, use-case specifications, current architecture and grouped ERDs; review critical state/sequence diagrams. | Diagrams match source, requirements are labeled reconstructed/validated appropriately, and terminology is shared. |
| 4 Complete evaluation evidence | Execute only necessary isolated tests/experiments; collect environment/telemetry; preserve failed and mixed runs; generate tables/plots. | RQs have assessable evidence or explicitly limited conclusions; no simulator result is mislabeled as a real provider/production result. |
| 5 Draft the technical core | Write Chapter 4 design/implementation and Chapter 5 contributions using problem–solution–result reasoning. Write each language counterpart after claim review. | Every main explanation links to evidence; overlapping material is cross-referenced rather than duplicated. |
| 6 Draft framing chapters | Write requirements, concise technical foundations, introduction, and conclusions; write both abstracts last. Verify scholarly references before insertion. | Objectives, contributions, results, limitations, and future work agree in both editions. |
| 7 Review and submission packaging | Technical review, bilingual parity, citation/asset checks, redaction, visual page review, clean rebuild, and final institutional checklist. | Two reproducible PDFs plus editable sources and sanitized provenance; no placeholders, stale names, unresolved citations, or unsupported achievements. |

Keep future improvements distinct: possible service extraction, personalized recommendation research, broader currency handling, stronger independent security assessment, multi-node resilience, and long-duration financial/load evaluation are candidates only where the current evidence supports identifying the gap. Do not portray proposed work as part of the completed system.

## 11 Review decisions and verification record

The review decision is whether to proceed with the six-chapter bilingual structure and the four primary contributions above. Before producing the cover, obtain the official title/metadata and applicable university format. Before writing numerical conclusions, choose whether the report will evaluate the historical VM image, a new frozen current build, or both as clearly separated studies.

Verification performed for this planning deliverable: read template source; extract all three sample PDFs and render selected pages; inspect implementation/configuration/test sources; read selected historical raw verification/verdict JSON; check local LaTeX tools/packages; run `node server/scripts/check-architecture.js` successfully. That static check allows recorded size debt and is not a proof of architectural purity. Application suites and report compilation were not run because this phase changes planning documents only.
