# `@thomasfosterau/effect-biz/bills`

Supplier bills and supplier credits: what suppliers charge a company and take off again, and who approved it. Guide: [`docs/bills/`](../../../../docs/bills/).

## Boundary

The module is two abstract services, and holds no state: the entities, the services that a provider implements, the rules and the web APIs. `packages/orm/src/bills/` is the provider that stores it, with the subscribers that join it to approvals and parties. Nothing here may need it.

Imports only core's foundation, the party, catalogue, purchasing, payment terms, tax and workflow modules, inventory and the ledger (from `./LedgerLink` alone, which stays out of the barrel), effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). Purchasing never imports it: what an order learns of its bills comes through events. It pays nothing.

## Invariants

- **An event carries ids, numbers, dates, quantities and amounts**, never a name, an address or what somebody wrote. The supplier's name and address on a bill are a snapshot, and stay when the party is merged or renamed.
- **`make` validates and authorises**, and a provider does neither. It reads other modules and asks for approval as the caller, so it may answer `Forbidden`.
- **A supplier's number counts once** for a company, supplier and kind, whatever its case and spaces, until that bill is voided. The store holds this, as two people may enter it at once.
- **A status is always `statusOf`** the rest of the bill, through `derived` in `internal/rules.ts`. Never set it.
- **Tax, total, schedule and base amounts are always worked out**, of a draft too, and again when it is submitted. Never take them from a caller.
- **An approved bill never changes**: it is voided, and entered again. That it is `disputed` is not its status: it still counts, and only what pays it waits.
- **A bill is matched when it is submitted**, to what the approved ones left of its orders, by `Matching.match`. What is off is kept as its `mismatches`, and is `None` again once the draft changes. Never approve one without matching it.
- **A credit note is matched to the return it names**, by `Matching.matchCredit`, with what other approved credit notes have of it. One that names none is matched to nothing, and never approved without the policy.
- **Whatever approves a bill, or voids an approved one, counts it** on its orders in the same unit of work (`tallied`), onto the very read that it was matched to, which is what stops two from passing at once.
- **Approving never posts.** The subscriber in `./LedgerLink` does, after the event: one journal for each bill, keyed by its id, and its opposite once it is voided. Its amounts are those of `base`, never worked out again.
- **Goods received and not billed come to zero** once all that came is billed: what a bill debits is always its own amount, and `internal/clearing.ts` says what to add to it. Never work the difference out inside a bill's journal, as goods may come after it.
- **A decision counts only for the request that is waited for** (`submission.requestId`).
- **Nothing is ever `archived`**: a bill is voided, and stays.
- **A command added to the service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

## Terms

- **Bill** — what a supplier charges. Never an invoice, which is what a company charges its customers.
- **Credit** — a supplier's credit note, whose amounts are positive and take off what is owed.
- **Supplier's number** — theirs, as they wrote it. The bill's **number** is the company's own.
- **Order link** — the line of a purchase order that a bill's line charges for, and which **part** of it: the goods or the freight.
- **Mismatch** — something of a bill that is further off from its orders than the company's **tolerances** let through.
- **Cleared** — what bills take off what was received and not billed. The **variance** is what they were for beyond what the goods came at.
- **Dispute** — the company has told the supplier that an approved bill is wrong, and does not pay it meanwhile.
- **Base** — what it comes to in the company's base currency, at the rate of its date.
