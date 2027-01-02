# `@thomasfosterau/effect-biz/pos`

Point of sale: a company's stores and their registers, the shifts worked on them and what was counted when each closed, and the gift cards and store credit that the company owes goods for. Guide: [`docs/pos/`](../../../../docs/pos/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/pos/` is the provider that stores it, and nothing here may need it.

Imports core's foundation (`packages/core/src/*.ts`), the ids of a price list (catalogue), of a warehouse and its locations (inventory) and of a party, and effect-auth, an optional peer of core that this module needs.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **One shift is open on a register at a time**, and its numbers have no gaps. The register's `shiftId` and `shifts` hold both, so whatever opens or closes a shift changes the register in the same unit of work.
- **What happens to a shift is decided in `internal/tills.ts`**, and nowhere else: a provider only loads and stores.
- **The float, what moved and the variance come to the count, exactly.** Every amount of a shift is in its currency and in whole minor units, and only `Shift.expectedCash` says what should be there. `tests/pos/tills.test.ts` checks it for any run of happenings.
- **A closed shift never changes**, and no shift is opened again. A count that is out needs a reason, and the refusal says nothing of how much.
- **A store sells in one currency**, its first price list's.
- **A tender is a code of the host's**; `cash` alone means something here, as it goes in the drawer.
- **A card's or credit's balance is the sum of its entries**, never below zero, and its holds never come to more than it. What happens to one is decided in `internal/values.ts`, and nowhere else. `tests/pos/values.test.ts` checks it for any run of happenings.
- **A gift card's code is said once**, in the answer to `issueCard`, as `Redacted`. Only its digest is kept, and no event, error, log line or URL has any of it but `ending`. A card is held with its code, never by its id alone. `issueCard` takes no idempotency key: to answer one again, the code would have to be kept.
- **Nothing expires until the company says so**: the law differs by country, and none of it goes here.
- **Both surfaces call `internal/api.ts`**, and a service's new method goes on each, under one name (`pos.shift.close`). `tests/pos/Provider.test.ts` checks that they ask the same of a provider.
- **An event carries ids, codes of ours and amounts**, never a name, a reason or other personal data.

## Terms

- **Store**: a place where a company sells at the counter.
- **Register**: one till of a store, with one cash drawer.
- **Shift**: what happened at a register between a float and a count.
- **Float**: the cash in the drawer when a shift begins.
- **Drop**: cash taken from the drawer to the safe or the bank.
- **No sale**: the drawer opened while no cash moved.
- **Tender**: a way of paying.
- **Takings**: what sales took and refunds gave back, by tender.
- **Variance**: what was counted less what was expected.
- **Stored value**: money that a company owes in goods, as a gift card or a customer's store credit.
- **Hold**: an amount of one that is set aside for a sale, until it is spent, released or lapses.
