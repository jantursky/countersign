# Design

A calm admin look. The reviewer is often not technical and is about to sign something, so the content carries the screen and the chrome stays quiet. One accent. Approve and reject never look alike.

## Palette

| Token                | Light     | Dark      | Use                           |
| -------------------- | --------- | --------- | ----------------------------- |
| `--cs-bg`            | `#f6f7f9` | `#0f1216` | page                          |
| `--cs-surface`       | `#ffffff` | `#171c23` | cards, inputs                 |
| `--cs-surface-muted` | `#eef0f3` | `#1f262f` | code, secondary rows          |
| `--cs-border`        | `#dfe3e8` | `#2d3641` | 1px borders                   |
| `--cs-text`          | `#1b2430` | `#e7ebf0` | body                          |
| `--cs-text-muted`    | `#5b6675` | `#9aa6b5` | meta, labels                  |
| `--cs-accent`        | `#2f6499` | `#6ea8dc` | links, focus ring, selection  |
| `--cs-approve`       | `#1d7a53` | `#3fb987` | approve button, added values  |
| `--cs-on-approve`    | `#ffffff` | `#06170f` | text on approve               |
| `--cs-reject`        | `#b3362c` | `#f0857c` | reject action, removed values |
| `--cs-on-reject`     | `#ffffff` | `#220705` | text on reject                |
| `--cs-warn`          | `#8a5a00` | `#e3b25a` | expiry, pending               |

## Type

System UI stack in the components (they live inside someone else's admin). Demo uses Inter Variable (`@fontsource-variable/inter`, OFL). Monospace: `ui-monospace, SFMono-Regular, Menlo, monospace`. Sizes 12 / 13 / 14 / 16 / 20 px, weights 400 / 500 / 600. Numbers that can be compared use `font-variant-numeric: tabular-nums`.

## Shape and spacing

- Spacing on a 4px grid: 4, 8, 12, 16, 24, 32.
- Radius: 6px for controls, 10px for cards.
- Borders do the separating. No shadows except a focus ring: `0 0 0 2px var(--cs-surface), 0 0 0 4px var(--cs-accent)`.
- Controls are at least 36px high, 44px on touch screens.

## Components

- Primary button: filled `--cs-approve`, label says what will happen ("Approve", "Approve with changes").
- Reject: outlined `--cs-reject`; filled only on the confirming step, after the reason field opens.
- Cards: `--cs-surface`, 1px `--cs-border`, 16px padding.
- A changed value shows the old one struck through and the new one next to it. Color is never the only signal.

## Do

- Show every argument that will run, not only the editable ones.
- Render agent-provided content as text.
- Keep light and dark at AA contrast.

## Don't

- No gradients, glows, emoji or decorative icons.
- No green for anything that is not approval or success, no red for anything that is not rejection or failure.
- Don't hide the reject action in a menu.

## Logo

Two slanted bars, each split into a lighter upper and a darker lower facet. No other elements.

| Part      | Upper facet            | Lower facet            |
| --------- | ---------------------- | ---------------------- |
| Left bar  | `#8d72f3` to `#8164f5` | `#5b41e3` to `#573de3` |
| Right bar | `#a98ef9` to `#9a7df9` | `#7f5ffa` to `#6749f3` |

The same colors work on light and dark backgrounds. They are for the mark only; the UI accent is `--cs-accent`.
