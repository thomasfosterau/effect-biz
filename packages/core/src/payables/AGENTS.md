# `@thomasfosterau/effect-biz/payables`

What a company owes: a payable for each thing due, what is outstanding of it, when it is due and how late it is; the bank accounts that it pays into; and the batches of payments that it makes. Guide: [`docs/payables/`](../../../../docs/payables/).

## Boundary

The module is an abstract service, and holds no state: the entities, the services that a provider implements, the rules and the web APIs. `packages/orm/src/payables/` is the provider that stores it, with the subscribers that join it to bills, parties and approvals. Nothing here may need it.

Imports only core's foundation, the party, workflow and ledger modules (the ledger from `./LedgerLink` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). It knows no document by its module: a payable names its own by an `EntityRef`, so that wages and expense claims can be owed as bills are. What makes payables of a module's documents is a link in the provider, or the host's own subscriber over `./PayableRecorder`, and that module never imports this one.

## Invariants

- **An event carries ids, dates and amounts**, never a name, the payee's reference or the reason of a hold.
- **`make` validates and authorises**, and a provider does neither.
- **A document is owed once**: one payable for each of its instalments, however often it is recorded. The store holds this.
- **Nobody changes a payable's amount**, and no web API makes one: what follows its document does, in the provider or through `PayableRecorder`, which is for modules and is on neither `./HttpApi` nor `./Rpc`.
- **`status` and `outstanding` are always worked out** of the rest, in `internal/rules.ts`. Never set them.
- **What is owed as at a day is added up from `entriesOf`.** An entry never changes and is never taken out: what undoes one is another, on its own day. No entry counts from before the payable's own day.
- **Ageing takes credits off, and counts what is held**: it is owed still.
- **Amounts of different currencies are never added up.**
- **Bank details are `Redacted` from the schema that decodes them on**, and only `PayeeAccounts.reveal` gives them out, with an event. They are never in `PayeeAccount`, an event, an error or a log line; an error names the scheme. Never unwrap them but where they are parsed, stored or written to a bank file.
- **An account never changes**, but for its status and the party that its payee was merged into. Never add an `update`.
- **Nothing is paid into an account that is not `verified`**, and whoever entered one may not verify it, unless the host opts in with `PayablesSettings`.
- **One batch pays a payable at a time.** `paying` names it, and is written in the unit of work that writes the batch, so that the payable's version guards it. Never pay one that another batch has.
- **What a payment took off a payable is a settlement, and is never taken out**: one that came back gets a `returnedOn`. A cancelled payable gets none any more: what was paid of it, or comes back, is a payable of its own (`countering`).
- **What is paid is kept in the company's base currency too**: each item as `Rules.baseOf` splits what the payable came to, at its document's rate, and each payment at the rate that the batch was paid at. Never work either out again later: what comes back takes back just that.
- **A batch is checked again when it is submitted and when it is exported** (`Batches.checked`), as its payables and accounts change without it.
- **A dispute and a hold are apart**: each is taken off by what put it there, and `held` is either.
- **`./LedgerLink` posts what the batch kept**, and never converts. What a kind of document was posted to is the host's to say.
- **An exported batch is never cancelled or changed**, only confirmed: the bank may have it.
- **No bank's layout is in core.** `./BankFiles` is a port that the host fills.
- **A command added to the service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

## Terms

- **Payable** — an amount that is to be paid to somebody on a day, or a credit of theirs.
- **Payee** — the party that is to be paid.
- **Credit** — a payable whose amount is positive too, and takes off what is owed.
- **Reference** — what a payment quotes for the payee to know it by: their own number. The **number** is the company's own.
- **Held** — owed, and not to be paid for now.
- **Payee's account** — a bank account of a payee that the company pays into. Its **details** are the name it is held in and its numbers, and its **ending** is how the number ends.
- **Payment batch** — what several payees are paid in one go. Each **payment** of it pays one payee, and each of a payment's **items** is what it pays of one payable.
- **Settlement** — what a payment took off a payable. It is **returned** once the money came back. A payment that was never made is **rejected**.
- **Ageing** — what each payee is owed, by how many days past due it is. A **band** is some of those days.
