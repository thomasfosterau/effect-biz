# `@thomasfosterau/effect-biz/party`

Parties: the organisations and people a business deals with, shared by every module that has a customer, supplier, contact or employee. Guide: [`docs/party/`](../../../../docs/party/).

## Boundary

Imports only core, the payment terms module (for the code that a profile names terms by), the SQL foundation (in `./Sql` and `internal/tables.ts` alone), effect-jsonapi (an optional peer, in `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the service authorises its own commands). No jurisdiction's rules: identifiers and addresses are checked through core's localisation ports. A `Party` holds no terms of trade: those are its profiles', one per company. A profile names payment terms by their code, unchecked. Tax codes, price lists and what a customer owes are not here until the modules that define them exist.

## Invariants

- **One party per organisation or person, whatever roles it plays.** Its kind never changes.
- **Every command** validates its input, authorises (`party:*` on `Party::"<id>"`), then loads, decides and commits in one `UnitOfWork`, recording its event in the batch. One that changes nothing writes and records nothing.
- **A party's own commands are in `internal/commands.ts`**, handled by its effect-domain aggregate and run through the repository's `execute`.
- **Exactly one default address per type, and one preferred contact mechanism per kind**, for any the party holds: every command settles them.
- **An identifier belongs to one party of a tenant**, archived or not. The service checks it, and `./Sql` holds it with a unique index, since two concurrent commands can both pass the check.
- **An account is linked to one person of a tenant**, and only to a person. The service checks it, and `./Sql` holds it with the same index. An archived person's account resolves to nobody.
- **A merged party is a tombstone.** `merge` moves everything it held to the survivor in one batch, the tombstone's write staged first so that a unique index sees an identifier given up before it is taken. A collection added to `Party` must be moved and emptied there too (`Absorb`, `MergeInto`). `ensureNotMerged` refuses every later command.
- **At most one customer and one supplier profile per party and company**: the profile's id is made of theirs.
- **Personal data stays in the party.** Its fields carry `PersonalData.annotate`; an event payload carries ids, kinds and field names, plus extensions whose schema holds none; no error carries a value.
- **`PartyRepository.matches` defines `find`**, and both stores answer from `internal/lookups.ts`: `matches` compares a party's lookups with a query's, and `./Sql` stores the first and looks up the second. A new condition goes there. A lookup whose value changes for the same party needs a migration that rewrites the stored ones.
- **Both API surfaces have every command and query.** One added to `Parties` or `Profiles` is added to `./HttpApi` and `./Rpc`, which stay out of the root. Nothing that identifies or reaches a person is a query parameter: URLs are logged. A change to the HTTP contract shows in the OpenAPI snapshot of `packages/core/tests/party/Api.test.ts`.
- **The tables are declared in `internal/tables.ts` alone**: a party is one row with its lists as JSON, and `party_lookups` is derived from it in the same batch, never read back into a party.
- **Every suite in `packages/core/tests/party/` runs on every store** (`packages/core/tests/party/stores.ts`): memory, SQLite, D1's batch commit, and Postgres when `EFFECT_BIZ_PG_URL` is set.

## Terms

- **Role** — what a party is to the business (`customer`, `supplier`, `contact`, `employee`, or a host's own).
- **Contact mechanism** — one way of reaching a party: an email address, a phone number or a website.
- **Relationship** — held by one party, naming another: a person is `contact-of` an organisation.
- **Profile** — the terms one of the tenant's companies trades with a party on, as its customer or its supplier.
- **Lookup** — one thing a party is found by (an identifier, an email address, a name), as a row of `party_lookups`.
- **Survivor** — the party that others were merged into.
- **Snapshot** — who a document was for, as they were when it was raised.
- **Extension** — a host's own typed field on a party, by namespace (core's `./Extension`).
