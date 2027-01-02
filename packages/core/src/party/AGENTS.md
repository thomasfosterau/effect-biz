# `@thomasfosterau/effect-biz/party`

Parties: the organisations and people a business deals with, shared by every module that has a customer, supplier, contact or employee. Guide: [`docs/party/`](../../../../docs/party/).

## Boundary

Imports only core, the payment terms module (for the code that a profile names terms by), the imports module's `Importer` (in this module's importers alone), effect-jsonapi (an optional peer, in `./HttpApi` and `./Client` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the service authorises its own commands). How parties are kept is a provider's: `@thomasfosterau/effect-biz-orm` has one. No jurisdiction's rules: identifiers and addresses are checked through core's localisation ports. A `Party` holds no terms of trade: those are its profiles', one per company. A profile names payment terms by their code, unchecked, and its tax treatment and account category are text for the rules of those modules to name. Price lists and what a customer owes are their own modules'.

## Invariants

- **One party per organisation or person, whatever roles it plays.** Its kind never changes.
- **Every command** validates its input and authorises (`party:*` on `Party::"<id>"`, and on `Party::"*"` to create), before it asks the provider. One that changes nothing records nothing.
- **A party's own commands are in `internal/commands.ts`**, handled by its effect-domain aggregate, which providers run (`./ProviderInternal`).
- **Exactly one default address per type, and one preferred contact mechanism per kind**, for any the party holds: every command settles them.
- **An identifier belongs to one party of a tenant**, archived or not. The provider holds it, also against two commands at once.
- **An account is linked to one person of a tenant**, and only to a person. The provider holds that too. An archived person's account resolves to nobody.
- **A merged party is a tombstone.** `merge` moves everything it held to the survivor in one commit. A collection added to `Party` must be moved and emptied there too (`Absorb`, `MergeInto`). `ensureNotMerged` refuses every later command.
- **At most one customer and one supplier profile per party and company**: the profile's id is made of theirs.
- **Personal data stays in the party.** Its fields carry `PersonalData.annotate`; an event payload carries ids, kinds and field names, plus extensions whose schema holds none; no error carries a value.
- **Both API surfaces have every command and query.** One added to `Parties` or `Profiles` is added to `./HttpApi` and `./Rpc`, which stay out of the root. Nothing that identifies or reaches a person is a query parameter: URLs are logged. A change to the HTTP contract shows in the OpenAPI snapshot of `packages/core/tests/party/Api.test.ts`. The groups are in `internal/httpGroups.ts` and `internal/rpcGroups.ts`, apart from their handlers.
- **`./Client` is for browsers**: nothing that it imports may need a service, storage or effect-auth. `vp run check` bundles it and fails on server code.
- **A read by a merged party's id asks to read the survivor too**, which is what it gives.

## Terms

- **Role** — what a party is to the business (`customer`, `supplier`, `contact`, `employee`, or a host's own).
- **Contact mechanism** — one way of reaching a party: an email address, a phone number or a website.
- **Relationship** — held by one party, naming another: a person is `contact-of` an organisation.
- **Profile** — the terms one of the tenant's companies trades with a party on, as its customer or its supplier.
- **Survivor** — the party that others were merged into.
- **Snapshot** — who a document was for, as they were when it was raised.
- **Extension** — a host's own typed field on a party, by namespace (core's `./Extension`).
