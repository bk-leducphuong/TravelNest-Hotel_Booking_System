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
