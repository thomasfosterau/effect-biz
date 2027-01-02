# `@thomasfosterau/effect-biz/receivables`

What customers owe a company, and what they paid: a receivable for each thing due, what is set against it, and how late it is. Guide: [`docs/receivables/`](../../../../docs/receivables/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, the rules and the web APIs. `packages/orm/src/receivables/` is the provider that stores it, with the subscribers that join it to invoices and parties. Nothing here may need it.

Imports only core's foundation, the party module, effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). `./LedgerLink`, which stays out of the barrel, imports the ledger module and the names that invoicing posts under, and `./SalesLink`, out of it too, imports invoicing and sales. Nothing else here knows a document by its module: a receivable names its own by an `EntityRef`. What makes receivables of a module's documents is a link in the provider, and that module never imports this one.

## Invariants

- **An event carries ids, dates and amounts**, never a name.
- **`make` validates and authorises**, and a provider does neither.
- **A document is owed once**: one receivable for each of its instalments, however often it is recorded. The store holds this.
- **No caller makes a receivable or changes one.** Only what follows its document does, a payment and an allocation.
- **A payment and its receivable are written in one unit of work**, with what it is set against, and voided in one.
- **An external key is recorded once** for a company. The same key gives back what is there, and never changes it.
- **The receivable account comes to what is open**, in the base currency: a payment is posted at its own rate, and an allocation posts the difference. Whatever changes `outstandingBase` is posted here or by what issued its document.
- **It moves no money**, and holds no card or bank details: `externalKey` and `reference` are all it has of the system a payment came from.
- **Every change goes through `internal/books.ts`**, which works out `status`, `outstanding` and `outstandingBase`. Never set them elsewhere.
- **The last of a receivable takes all that is left of its base amount**, so that no cent stays behind.
- **Nothing more than is left of either is ever allocated**, and nothing between two customers, companies or currencies.
- **A receivable that is cancelled has no allocation that counts**: they are undone with it.
- **What is owed on a day is added up from `entriesOf` and `allocationEntriesOf`.** An entry never changes and is never taken out: what undoes one is another, on its own day. An allocation's two add up to nothing, so it changes no customer's total.
- **A statement leaves allocations out**, and its closing balance is what the ageing of that day comes to.
- **`OnlinePayments` only translates**: what is recorded once is decided by the external key, never there.
- **An order is told how much of it was paid as things are now**, not by an event alone, and by the version that was read, so that the last to tell it knew the most.
- **Amounts of different currencies are never added up.**
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which the contract test compares.

## Terms

- **Receivable** — an amount that a customer is to pay by a day, or a credit of theirs.
- **Credit** — what takes off from what is owed: a credit note, or a payment.
- **Payment**, **refund** — money a customer paid, and money paid back to them. A refund is **owed**: it takes up the credit it is set against.
- **External key** — what another system knows a payment by.
- **Allocation** — some of a credit, set against something owed.
- **Outstanding** — what is left of a receivable: not paid yet, or not used yet.
- **Exchange difference** — what an allocation takes off the credit in the base currency, less what it takes off what is owed. It is posted to `exchange.gain` or `exchange.loss`.
