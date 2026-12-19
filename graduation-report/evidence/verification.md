# Latest editorial verification — 19 December 2026

See [the Vietnamese editorial verification record](2026-12-19-vietnamese-editorial-review.md) for the latest 113-page Vietnamese and 109-page English builds, preservation checks and checklist status. The dated records below describe earlier verification runs and remain intact.

# Complete manuscript verification

Date: 14 December 2026. Application source and test revision: `dcd6d1a0f057975cfa1a774790d7d74ca08abb55`. The unrelated untracked `loadtest/loadtest/` directory was left untouched. HEAD advanced during authoring to seeder-image commit `57af3c688059598f13df40f7a5e79d3e42d211fc`; all cited application files still match their recorded source hashes. Test results remain attributed to the tested revision.

## Report builds and contents

`make -C graduation-report all` completed for both editions. Final A4 PDFs have **84 Vietnamese pages** and **86 English pages**, including two covers, acknowledgements, both abstract languages, contents, lists, terminology, six chapters, references and three appendices. There are 23 numbered figures, including the shared vector chart and local guest screenshot. The report is a complete technical manuscript; the registered title wording and current institutional submission requirements still require administrative review.

Tested environment: XeTeX 0.999993 (TeX Live 2022/dev/Debian), latexmk 4.76, Biber 2.17; TeX Gyre Termes/Heros and DejaVu Sans Mono. Body text is 13 pt, with scoped compact tables and explicit diagram fonts. Shared numeric macros, six measured-result tables and the load plot are generated from one curated JSON.

Final logs contain no unresolved citations/references, missing glyphs, overfull boxes or font-size substitution warnings. Babel reports unavailable preloaded Vietnamese hyphenation patterns. Mild underfull paragraph notices remain after widow/orphan control. Caption also notes that hypcap is unavailable for the inline final validity table. These notices do not indicate clipped or overlapping text.

## Structural and provenance checks

`make -C graduation-report check` passed: six paired chapters and three paired appendices; 199 semantic labels with matching heading and citation order; 127 source records; 31 claim links; all 35 locally available historical raw artifact hashes. The checker also validates registered visual-asset hashes, referenced assets and absence of writing placeholders/control characters. Structural parity is not a semantic translation certification.

`git diff --check` and report-source whitespace checks passed. The original planning documents were not modified. No application source or test file was changed as part of report work.

## Fresh application verification

Runtime: Node v24.18.0 and Yarn 4.13.0. Full runner JSON stayed under `/tmp`; curated aggregates retain commands, counts and runner-file hashes.

| Scope               | Command                                                          | Outcome                                          |
| ------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| Backend unit        | `yarn workspace @travelnest/server test:unit --maxWorkers=2`     | 1,183 passed, 2 skipped, 199 passing suites      |
| Guest unit          | `yarn workspace @travelnest/client test:unit`                    | 60 passed                                        |
| Property admin unit | `yarn workspace @travelnest/admin-client test:unit --run`        | 52 passed                                        |
| Platform admin unit | `yarn workspace @travelnest/superadmin-client test:unit --run`   | 30 passed                                        |
| Backend integration | `yarn workspace @travelnest/server test:integration --runInBand` | 73 passed, 16 failed; 13 suites passed, 1 failed |
| Architecture        | `node server/scripts/checks/architecture.js`                     | Passed against the recorded ratchet baseline     |

JSON reporter/output flags used during execution are recorded in `shared/experimental-data/curated/results.json`. Integration used disposable MySQL 8 and Redis 7 Testcontainers, schema initialization from models, and stopped the containers afterward. This does not validate the full upgrade migration chain.

Every integration failure was in `cancellation-refunds.test.js`: its inventory test double exposes `releaseRooms` but omits `publishAvailabilityChangedAfterCommit`, now called by cancellation. The actual inventory interface exports the function. Most cases fail before reaching their intended assertions; this is reported as current integration failure, not as absent production functionality or a passing financial suite. No repair/rerun claim is made.

## Historical results and references

Allowlisted aggregates were inspected from six contention verifications, a refund base run, eight separate focused refund cases, one payout component verification, the local baseline, six local capacity summaries and P7 summaries/verdicts. Exact paths and hashes are in `experiments.json`; raw payloads, provider journals and environment secrets were not copied into the report.

Current execution and historical results remain separate. The financial cases use a simulator; connected-account transfer is not bank settlement. Raw VM P2 data was unavailable locally, so the manuscript contains qualified qualitative analysis and a configuration comparison without asserting validated VM capacity figures. Primary documentation URLs were checked on 14 December 2026 and recorded in `external-references.json` and the bibliography.

## Visual review

Both complete PDFs were rendered to contact sheets and every page reviewed for overall layout. Figure pages were additionally rendered at a 1,400-pixel page dimension. Reviewed details include cover identity, Vietnamese diacritics, both abstracts, use-case and result tables, all diagram topologies, sequence-label spacing, chart axes/legend, bibliography, appendix headings and reproduction commands. Final affected pages were re-rendered after correcting graph routes, preserving spaces in command/API paths, and removing isolated ending lines.

Diagrams use shared editable TikZ sources. The anonymous local guest screenshot was captured on 14 December 2026 with a 1440x1000 viewport and seeded data; missing-image states were preserved and the screenshot was not edited. The screenshot is layout illustration rather than evidence of transaction completion. Contact sheets and high-resolution review renders remain under ignored `build/` directories.

System Poppler (`/usr/bin/pdftoppm`, `/usr/bin/pdftotext`, `/usr/bin/pdfinfo`) provided rendering/extraction because the bundled wrapper required a newer host libc.

## Operational boundaries

No production commands, new load experiments, real financial operations, destructive shared-database changes or message sending were performed. A completed report does not imply that every stated application objective passed evaluation: integration-double drift, administrative capacity-reduction limits, incomplete long-duration evidence and missing VM artifacts are documented findings.

## Review revision — 15 December 2026

Application revision: `6f14947073eb90e53c71a28607736946530a4ed7`. Backend unit rerun: 201 passing suites, 1 skipped suite, 1,195 passing cases and 2 skipped cases. Isolated integration rerun: 14 passing suites, 92 passing cases, no failures or skips. Full Jest JSON outputs are in `/tmp/trestay-report-unit-revised.json` and `/tmp/trestay-report-integration-revised.json`; SHA-256 values are in the curated aggregate. Frontend unit observations remain dated 14 December. Twenty selected passing integration assertions are mapped to TC-01–TC-20 in functional-cases.json.

Local screenshot capture authenticated through Keycloak with existing fixture accounts. Checkout capture created two expiring temporary holds, without confirming a booking or initiating payment. Cancellation was viewed without submission. Property payout screens contain no rows and are captioned as empty-state examples. Platform and property pages were read without financial mutations. A bounded, non-replacing image seed (`--hotels-only --resume --no-replace --limit=12`) added 48 images and variants for 12 local fixture hotels, preserving existing images; source assets came from the repository. No production access or new load experiment was performed.

Source-size methodology and measured outputs are preserved in scripts/product-statistics.py and curated/product-statistics.json. Counts include comments and exclude tests/generated/dependency/seed/infra/script trees; route registrations are not advertised as unique fully mounted URLs. Library versions were resolved from locally installed package metadata, separately from manifest version ranges.

### Final document checks

Both editions build successfully at 101 pages. Contact sheets were inspected across the complete editions; the final room-selection page and bibliography/appendix pages were re-rendered after layout refinements. Checks cover cover/signature differences, Vietnamese glyphs, uppercase headings/lists, diagrams, functional-case tables, complete DECIMAL precision/scale, locale-specific numeric formatting and all seven localized application screens. Source identifiers were removed from printed bibliography notes while the original snapshot remains in evidence/history.

Final XeLaTeX logs have no overfull boxes, missing glyphs, undefined references/citations or duplicate labels. Remaining notices are the unavailable Vietnamese hyphenation patterns and the harmless hypcap notice for an inline validity-table caption. Architecture verification passed. `make check` passes with 238 paired semantic labels, 136 source records, 31 claim links and all 35 available historical raw hashes.

## Editable draw.io conversion — 17 December 2026

Converted all 29 non-chart diagrams into native editable draw.io documents, each with Vietnamese and English pages. The use-case, architecture, ERD, sequence and state views retain 171 original relationships and their labels. The class and activity views were converted as well. Original TikZ inputs and the previous asset register remain in evidence history; the measured load chart remains PGFPlots. No application source, historical measurement or test aggregate was rebaselined for this conversion.

Draw.io Desktop 32.5.5 produced 58 cropped vector PDFs with embedded editable diagram metadata. Native structural validation reports zero errors and warnings for all 29 documents. The report validator checks page IDs, native objects, bilingual geometry/topology, preserved labels and relationships, archived-source hashes and current export fingerprints. Independent PDF text checks found no missing source-label words; Poppler reports no raster images in any diagram export.

Both editions build successfully: Vietnamese 108 pages and English 110 pages. Every page was reviewed in rendered contact sheets, with representative use-case, architecture, ERD, sequence and state pages inspected at 1,400 pixels. Diagram previews were also reviewed. Final XeLaTeX logs contain no overfull boxes, missing glyphs, undefined references/citations or duplicate labels. The existing Vietnamese hyphenation and inline-caption hypcap notices remain.

`make check` passes with 238 paired semantic labels, 136 source records, 31 claim links and all 35 historical raw hashes; current application HEAD differs from the inspected revision, but all cited source hashes still match. `git diff --check -- graduation-report` passes. Application tests were not rerun for this diagram-only conversion; the dated 14–15 December observations remain unchanged. Final PDF page counts and SHA-256 values are recorded in delivery.json, with the prior delivery receipt archived. The editable source ZIP is generated under ignored build/drawio/.
