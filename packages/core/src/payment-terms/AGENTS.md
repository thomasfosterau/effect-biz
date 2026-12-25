# `@thomasfosterau/effect-biz/payment-terms`

Payment terms: when a document is due, in how many instalments, and what paying early takes off. Guide: [`docs/payment-terms/`](../../../../docs/payment-terms/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/payment-terms/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries the id and the code**, never a name.
- **A code never changes and is never freed**, so that a document's code always means the same terms: an archived one keeps its code, and `named` finds it.
- **`PaymentTerm.schedule` is pure**, and its instalments add up to the total exactly (`Money.allocate`). A schedule is worked out, never stored here: a document that must not change keeps the one it was given.
- **Whoever names terms does not check the code** (a party's profile, a sales order). Only `named` and `schedule` refuse one that no terms have.
- **A method added to `PaymentTerms` goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Payment terms** — when a document is to be paid, under a code that documents name: `NET30`.
- **Instalment** — one of the payments a total is made in: its **parts** against the others', and when it is **due**.
- **Early payment** — a percentage off for paying the whole document within some days.
- **Schedule** — what terms come to for one document: a day and an amount for each instalment.
