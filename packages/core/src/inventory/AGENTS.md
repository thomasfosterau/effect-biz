# `@thomasfosterau/effect-biz/inventory`

Inventory: warehouses and their locations, the stock ledger, reservations, lots and serial numbers, and what stock is worth. Guide: [`docs/inventory/`](../../../../docs/inventory/).

## Boundary

Imports only core's foundation (`packages/core/src/*.ts`).

## Invariants

- **An event carries ids**, never a name or other personal data.

## Terms

- **Warehouse** — to define.
