# Contributing

NEED2BUILD is built around one rule: real records only. No seeded
activity, no invented counts, no fake testimonials, ever.

## Before you change anything

- Read the Documentation surface in the app. It carries the full
  step-by-step build journal, the shortcomings register, and the
  ordered list of what is honestly NOT VERIFIED.
- Preserve append-only history. A correction is a new record.
- Keep English and Simplified Chinese at parity: add strings to
  `i18n/zh-source.json`, regenerate with `bun scripts/generate-zh.mjs`,
  and never hand-edit `client/src/zh.ts`.
- Phone first. Every surface must work at phone width in both
  languages with no horizontal overflow.

## Verification

Run the gate that covers your change, and the latest combined gate
before proposing a release:

```sh
bun scripts/step91-combined-gate.mjs
```

Gates pin exact check totals. If a gate fails, fix the cause. Never
weaken a check, lower a total, or cut a feature or wording to pass.
Historical gates pin their own step's numbers exactly; update a pin
only when the shipped shape legitimately changed, and say why.

## Pull requests

Say what changed, which gate you ran, and its exact result. Screenshots
at phone width in English and Simplified Chinese help for any visual
change.
