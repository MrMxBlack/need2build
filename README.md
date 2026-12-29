# NEED2BUILD

Users define the needs. Builders create the solutions. Testers prove they work.

NEED2BUILD is an independent community platform for the TapeOut ecosystem.
It is not an official TapeOut product. Members submit real problems as
needs, builders propose solutions, and testers verify what was built.
History is append-only: corrections are new records, never silent edits.
There is no wallet, no payment and no reward promise, and no activity is
seeded or invented: every count on the platform comes from real records.

The interface ships in English and Simplified Chinese, phone first.

## How it works

1. A member submits a need: the problem, why it matters, who experiences
   it, and what success looks like.
2. Other members support and discuss the need.
3. Builders submit proposals with an approach, timeline and limitations,
   then post progress updates and milestones.
4. A builder opens a testing request; testers try the product and leave
   structured feedback.
5. The need moves through open, building, testing and solved, with the
   full timeline readable at every step.

## Repository layout

- `client/` React interface, theme and generated Chinese dictionary
- `server/` typed server actions and the database schema
- `drizzle/` SQL migrations, applied in order
- `i18n/` Simplified Chinese source strings
- `scripts/` verification gates: real-use journeys, accessibility,
  security, bundle, language parity and combined release gates

## Running it

NEED2BUILD runs as a Muse web artifact (a TypeScript Space): the
platform provides the action runtime, database and blob storage through
`@hatch/space-sdk`, which is not published on npm. This repository is
therefore a complete source snapshot for reading, review and
contribution, not a standalone deployable app. Inside the Muse runtime:

```sh
bun install
bun run typecheck
bun run build
```

No environment variables or secrets are required by the source; see
`.env.example`.

## Verification

The `scripts/step*-check.mjs` and `scripts/step*-combined-gate.mjs`
files are the release gates. They drive the real server actions in
isolated sandboxes, probe phone surfaces in English and Simplified
Chinese, reject malformed input across every published action, and pin
exact check totals. A gate that fails is fixed, never weakened.

## License

See `LICENSE.md`: the owner chooses the license before the repository
is made public. Until then, all rights are reserved.

## Security

See `SECURITY.md` for how to report a problem. Please do not open a
public issue for a security report.
