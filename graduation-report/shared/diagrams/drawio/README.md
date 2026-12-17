# Editable report diagrams

These 29 draw.io documents replace the non-chart TikZ diagrams in both report editions. Every document contains **Tiếng Việt** and **English** pages. Shapes, labels, actors, lifelines, entities and connectors are native editable draw.io objects; they are not screenshots or flattened SVG imports.

Open a file in draw.io Desktop, edit the appropriate language tab, and save it here. Keep the page IDs and both language pages, with Vietnamese first and English second. Matching semantic node IDs and geometry make the two versions comparable. Entity diagrams retain the report's selected relationships and FK direction; they do not invent unverified cardinalities or additional schema columns.

From `graduation-report/`:

```sh
make diagrams
make all
make check
```

`make diagrams` exports changed sources with the installed draw.io Desktop CLI and Poppler. It never regenerates or overwrites editable `.drawio` files. Checked-in vector PDFs under `../exports/vi/` and `../exports/en/` let an unchanged checkout build without launching draw.io. `exports.json` records source and output fingerprints; stale exports fail `make check`.

For review previews, run:

```sh
python3 scripts/export-drawio.py --previews
```

PNG previews and temporary native export staging files stay under ignored `build/drawio/`. The editor inputs and final diagram PDFs are retained in the repository. The existing LaTeX files one directory above select the matching language PDF, preserving report figure labels and references.

After editing, review the PNGs and update the reviewed asset fingerprints in `evidence/assets.json` with a dated verification note. The checker deliberately reports unreviewed asset changes. `index.json` retains the conversion's node labels and relationships; intentional content changes must update that record as well as the report prose/evidence.

Original TikZ diagrams are archived under `../legacy-tikz/` for traceability. The measured load-test chart remains PGFPlots and is not part of this conversion.

## Files

| Diagram | Type | Editable source |
| --- | --- | --- |
| auth-sequence | sequence | [auth-sequence.drawio](auth-sequence.drawio) |
| booking-states | state | [booking-states.drawio](booking-states.drawio) |
| context | architecture | [context.drawio](context.drawio) |
| core-models | class | [core-models.drawio](core-models.drawio) |
| erd-booking | ERD | [erd-booking.drawio](erd-booking.drawio) |
| erd-catalog | ERD | [erd-catalog.drawio](erd-catalog.drawio) |
| erd-finance | ERD | [erd-finance.drawio](erd-finance.drawio) |
| erd-identity | ERD | [erd-identity.drawio](erd-identity.drawio) |
| erd-payout | ERD | [erd-payout.drawio](erd-payout.drawio) |
| erd-support | ERD | [erd-support.drawio](erd-support.drawio) |
| experiment-pipeline | architecture | [experiment-pipeline.drawio](experiment-pipeline.drawio) |
| frontend-layers | architecture | [frontend-layers.drawio](frontend-layers.drawio) |
| hold-sequence | sequence | [hold-sequence.drawio](hold-sequence.drawio) |
| hold-states | state | [hold-states.drawio](hold-states.drawio) |
| media-flow | architecture | [media-flow.drawio](media-flow.drawio) |
| modules | architecture | [modules.drawio](modules.drawio) |
| notification-flow | architecture | [notification-flow.drawio](notification-flow.drawio) |
| operations | architecture | [operations.drawio](operations.drawio) |
| payout-sequence | sequence | [payout-sequence.drawio](payout-sequence.drawio) |
| promotion-sequence | sequence | [promotion-sequence.drawio](promotion-sequence.drawio) |
| refund-sequence | sequence | [refund-sequence.drawio](refund-sequence.drawio) |
| refund-states | state | [refund-states.drawio](refund-states.drawio) |
| usecase-activity | activity | [usecase-activity.drawio](usecase-activity.drawio) |
| usecase-booking | use-case | [usecase-booking.drawio](usecase-booking.drawio) |
| usecase-inventory | use-case | [usecase-inventory.drawio](usecase-inventory.drawio) |
| usecase-overall | use-case | [usecase-overall.drawio](usecase-overall.drawio) |
| usecase-payout | use-case | [usecase-payout.drawio](usecase-payout.drawio) |
| usecase-platform | use-case | [usecase-platform.drawio](usecase-platform.drawio) |
| usecase-refund | use-case | [usecase-refund.drawio](usecase-refund.drawio) |
