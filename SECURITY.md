# Security

NEED2BUILD holds member records, proposals, testing feedback and
moderation history. It holds no wallet keys, no payment data and no
passwords: identity comes from the hosting platform.

## Reporting a problem

Please report security problems privately to the repository owner
through GitHub, not in a public issue. Include what you found, the
record or surface involved, and how to reproduce it. Do not include
another member's private data in the report.

## Ground rules the code already follows

- Every server action validates its input; malformed input is refused
  before it reaches storage.
- Member-supplied links are never fetched by the server, so a link
  cannot be used to reach private or internal hosts. Link liveness is
  recorded only from a human opening the link and marking what they
  saw.
- History is append-only. Withdrawal and moderation hiding remove a
  record from public lists without rewriting its past.
- Public profile links use opaque identifiers, never account identity
  keys.
- Exports are owner or member scoped, snapshot based, and never
  include another member's private rows.
