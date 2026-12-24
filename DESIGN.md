# FloorReplay design

FloorReplay is an evidence workbench for a merchandiser or order planner. Its visual identity is the hourly production board: the ruled output sheet and tally board a sewing line already reads. Ink-strong type, large tabular figures, hard horizontal rules, and one cobalt accent for interaction. Product truth, wording and behavior are defined in [PRODUCT.md](PRODUCT.md); this file records how they are drawn.

## Ground rules

- Light theme only. People work at a desk or tablet in daylight; there is no dark mode and no `.dark` token set.
- Desktop first. Tablet and phone get a real reading layout and 44px touch targets (`pointer: coarse`), not a scaled-down desktop.
- Every status is a written label. Color supplements text and never carries meaning alone.
- No decorative gauges, confidence percentages or ornamental charts. A chart is allowed only when it is drawn from the incident's own records and links to them.
- Wording is product copy, not decoration. Design changes alter presentation, not headings, labels, buttons or caveats.

## Color

Tokens live in `frontend/src/index.css` as OKLCH values. Neutrals are tinted toward the ink hue (255-262) so every grey belongs to the palette. The Tailwind `zinc` scale is re-mapped to the same neutrals, so legacy `zinc-*` classes render in palette.

| Role | Token | Use |
|---|---|---|
| Paper | `--background` `oklch(0.972 0.004 250)` | Page ground |
| Document | `--card` white | Panels, tables, forms |
| Ink | `--foreground` `oklch(0.2 0.02 262)` | Text and heavy rules |
| Board | `--board` `oklch(0.19 0.02 262)` | Top bar, active step |
| Accent | `--primary` `oklch(0.47 0.19 262)` (cobalt) | Primary actions, links, recorded output bars, focus ring |
| Limit | `--limit` / `-foreground` / `-border` (amber) | Evidence limits, next checks, observed shortfall |
| Danger | `--danger*` (red) | Errors, rejected, contradictions |
| Success | `--success*` (green) | Supported findings |
| Info | `--info*` (cobalt tint) | Neutral notices, abstain |

Each meaning color has a text-safe foreground (at least 4.5:1 on its own surface). Amber means an evidence limit and nothing else. Use the semantic classes (`bg-limit text-limit-foreground border-limit-border`), not palette classes.

## Typography

- **Archivo Variable** (self-hosted, `@fontsource-variable/archivo/wdth.css`) for the interface. Board figures and headings use the width axis (`font-stretch-semi-condensed`, bold); body text stays normal width.
- **JetBrains Mono** for source identifiers, formulas and structured records only.
- Scale: `text-xs` 13px for captions and secondary table columns, `text-sm` 15px for body in dense panels, `text-base` 16px for introductions. Nothing below 13px. Headings use `letter-spacing: -0.015em`.
- Numeric tables and figures use tabular numerals.

## Layout and shell

- One 72rem content column. Pages read in order: title, explanation, task controls, report content.
- The top bar is the board: ink background, logo, and on the right the account area (Workspaces and Operations for signed-in accounts, then the account name and sign-in control). Below it one `nav[aria-label="Primary"]` row holds the order workflow (Order decisions, Replay lab, Review queue, Imports) and, after a rule, a compact **Earlier versions** group (Shortfall investigations, Evaluation lab, Coverage archive). On phones each group is its own horizontally scrolling row; links never wrap.
- Pages and sections open with a heavy ink rule (`PageHeader`: 2px under the title; `Section`: 2px above the heading). Panels are white documents with a 1px border and a small (about 4px) radius.
- The incident page has a sticky section rail (`SectionRail`) that highlights the section in view. It is horizontal and scrolls on narrow screens.
- `/coverage/*` shows an archive notice and otherwise inherits the same tokens. It is not redesigned.

## Components

Shared primitives are in `frontend/src/components/board.tsx` and `components/ui/`.

- `PageHeader`, `Section`: ruled headings with a short explanation.
- `Ledger` / `LedgerCell`: the summary row that opens a working screen. A 2px ink frame with hairline cell dividers, a small label and one figure or status per cell. The order list counts orders by latest outcome, the order page shows the recommendation, gate, constraint tally and ship date, and the replay lab counts fixed, regressed, unchanged and not comparable cases. Cells reflow to two columns on phones.
- `BoardStat`: one cell of a ruled ledger row, with label, large figure and unit or status text. The shortfall cell uses the limit tone.
- `GateBanner`: a tinted header strip names the gate state and finding count; findings with the same rule, state and detail are listed once with every entity and fact ID they cover, so nothing is hidden and nothing repeats.
- `ConstraintCard`: constraint name, subject and status in the header; the arithmetic table right-aligns values and highlights the deciding last step; evidence sits under a hairline rule.
- `StatusTag`: bordered tag with a small leading meaning dot and text, tones `neutral | limit | danger | success | info`. The dot supplements the text; it never replaces it.
- `Limits`: inline callout for evidence limits and cautions. Caveats are always shown inline, never collapsed.
- `EvidenceLink` / `EvidenceList`: mono ID chips that open the source drawer (`.evidence-link`).
- `NativeSelect`, `FieldLabel`, shadcn `Input`, `Button` (variants include `board` for the dark bar), `Alert` (variants `limit`, `info`, `success`, `destructive`).
- `BucketStrip`: plan against recorded good output for each 15-minute interval. Bars are recorded output, a black line is the baseline plan, amber is the shortfall in the interval. Intervals the report did not count are dashed, labeled "Not counted" and explained in text; missing output is never drawn as zero, and records that arrived after the cutoff are not shown. Each column opens its source record.
- `ErrorBoundary`, `NotFoundPage`: error and 404 states.

## Interaction and states

- Visible 2px focus ring in cobalt, a skip link, and `aria-current` on navigation. Popovers dismiss with Escape and restore focus.
- Short feedback on controls (buttons press to `scale(0.96)`); frequent inspection actions are immediate. The one authored moment is the ledger settling in reading order when a replay resolves (360ms, a 4px rise and 3px blur from an already-visible state, 50ms stagger). Nothing else enters with motion. Reduced motion is honored globally.
- Raised controls (buttons, selects) use `--shadow-control`, a hairline plus a short soft drop. Panels stay flat and ruled. Every native select carries the same ink chevron.
- Tables scroll inside their container and are keyboard-scrollable. Incident library records have a narrow-screen card layout.
- Every data view has loading, empty, error and unavailable states with written explanations.
- Print: the supervisor report prints from `.supervisor-export` / `.supervisor-report`; the print stylesheet in `index.css` depends on those class names and on `.app-header`.

## Provenance

Saved deterministic bundles, live analyses, historical model outputs and unavailable capabilities keep explicit labels. Synthetic-data and archive notices stay visible. Design changes must preserve evidence provenance and the notices defined in PRODUCT.md.

## Checks

`pnpm visual` (in `frontend/`) renders the order list, the earlier-version pages, workspaces, operations and the not-found page at 1440 and 390 pixels against the saved demo data, and writes screenshots plus an axe summary. It records violations without failing on them; the browser specs in `frontend/e2e/` assert them for the order pages. Before and after captures from the redesign are in `docs/v1/ui-baseline/`. The expected axe summary has no violations.
