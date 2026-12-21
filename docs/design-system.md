# Design system

These rules are permanent. Apply them to all future UI work unless I explicitly change them.

## Visual direction

- **Visual direction:** minimalistic, neutral dark, slick and professional — visually appealing without being overdesigned.
- Primary appearance: a neutral dark theme built on carefully chosen graphite/near-black surfaces, neutral typography and a restrained cool blue accent. A light variant may exist, but dark is the default. Do not use the former warm charcoal/amber direction.
- Absolutely avoid generic AI-generated dashboard aesthetics.
- Do not use decorative gradients or gradient backgrounds.
- Do not use excessive glow, glassmorphism, oversized cards, or unnecessary shadows or visual effects.
- Do not use unnecessary animations or decorative visual elements. Animation is allowed only when it communicates state or improves usability.
- Maintain strong typography, spacing, alignment and visual hierarchy.
- Use subtle borders and restrained surface contrast; prefer solid, low-contrast surfaces over layered effects.
- Use purposeful accent colours only for primary actions, active navigation, focus rings and status. Accent is not decoration.
- Prioritise accessibility, readability, responsiveness and usability over decoration.
- Data tables must be clean, structured and easy to scan: sentence-case headers, clear alignment and tabular numerals.
- Avoid unnecessary decorative elements and oversized dashboard cards.
- Apply the design system consistently across every page, navigation element, form, table, dialog, notification and error state.
- Reuse installed shadcn/ui primitives where appropriate. Ask before installing a new shadcn component, adding another UI library or dependency, or hand-building a component that shadcn can provide.

## Permanent typography system

- Primary font: **Geist Sans**; numerals and identifiers: **Geist Mono**. Both are already configured through `next/font/google` in `src/app/layout.tsx`. Do not add another font family without approval.
- Centralise the type system in `src/app/globals.css` as reusable semantic `type-*` utilities. Do not scatter arbitrary font sizes, font families, weights or letter spacing through components.
- Use only weights 400, 500 and 600. Use negative tracking only on headings; no wide or decorative letter spacing.
- Use sentence case by default. Avoid uppercase headings, eyebrow labels and table headers.
- Use `tabular-nums` (and Geist Mono where it improves scanning) for IDs, token counts, costs, latency and timestamps.
- Keep the scale bounded: no display/hero sizes above 30px. Hierarchy comes from weight, colour and spacing as much as size.
- Use muted foreground (`--muted-foreground`) for secondary text and foreground (`--foreground`) for primary text; never rely on colour alone.
- Form controls use readable text sizes (16px on small screens where browser zoom would otherwise trigger).

| Role | Utility | Size / line height | Weight | Tracking |
|---|---|---|---|---|
| Page title | `type-page` | 28px / 36px | 600 | -0.02em |
| Section heading | `type-section` | 20px / 28px | 600 | -0.015em |
| Subheading | `type-subheading` | 16px / 24px | 500 | -0.01em |
| Body | `type-body` | 14px / 24px | 400 | normal |
| Secondary/muted | `type-secondary` | 13px / 20px | 400 | normal |
| Label/helper | `type-label` | 13px / 18px | 500 | normal |
| Button/navigation | `type-control` | 13px / 16px | 500 | normal |
| Table header | `type-table-head` | 12px / 16px | 600 | 0.01em |
| Table data | `type-table` | 13px / 20px | 400 | normal |
| Meta/timestamps/badges | `type-meta` | 12px / 16px | 500 | 0.01em |
