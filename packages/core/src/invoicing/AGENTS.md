# `@thomasfosterau/effect-biz/invoicing`

Invoices: what a company bills its customers, the tax on it, when it is due, and what it is in the company's own currency. Guide: [`docs/invoicing/`](../../../../docs/invoicing/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/invoicing/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries ids**, never a name or other personal data.

## Terms

- **Invoice** — to define.
