# `@thomasfosterau/effect-biz/payables`

What a company owes: a payable for each thing due, what is outstanding of it, when it is due and how late it is; and the bank accounts that it pays into. Guide: [`docs/payables/`](../../../../docs/payables/).

## Boundary

The module is an abstract service, and holds no state: the entities, the services that a provider implements, the rules and the web APIs. `packages/orm/src/payables/` is the provider that stores it, with the subscribers that join it to bills and parties. Nothing here may need it.

Imports only core's foundation, the party module, effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). It knows no document by its module: a payable names its own by an `EntityRef`, so that wages and expense claims can be owed as bills are. What makes payables of a module's documents is a link in the provider, and that module never imports this one.

## Invariants

- **An event carries ids, dates and amounts**, never a name, the payee's reference or the reason of a hold.
- **`make` validates and authorises**, and a provider does neither.
- **A document is owed once**: one payable for each of its instalments, however often it is recorded. The store holds this.
- **No caller makes a payable or changes its amount.** Only what follows its document does.
- **`status` and `outstanding` are always worked out** of the rest, in `internal/rules.ts`. Never set them.
- **What is owed as at a day is added up from `entriesOf`.** An entry never changes and is never taken out: what undoes one is another, on its own day. No entry counts from before the payable's own day.
- **Ageing takes credits off, and counts what is held**: it is owed still.
- **Amounts of different currencies are never added up.**
- **Bank details are `Redacted` from the schema that decodes them on**, and only `PayeeAccounts.reveal` gives them out, with an event. They are never in `PayeeAccount`, an event, an error or a log line; an error names the scheme. Never unwrap them but where they are parsed, stored or written to a bank file.
- **An account never changes**, but for its status and the party that its payee was merged into. Never add an `update`.
- **Nothing is paid into an account that is not `verified`**, and whoever entered one may not verify it, unless the host opts in with `PayablesSettings`.
- **A command added to the service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

## Terms

- **Payable** — an amount that is to be paid to somebody on a day, or a credit of theirs.
- **Payee** — the party that is to be paid.
- **Credit** — a payable whose amount is positive too, and takes off what is owed.
- **Reference** — what a payment quotes for the payee to know it by: their own number. The **number** is the company's own.
- **Held** — owed, and not to be paid for now.
- **Payee's account** — a bank account of a payee that the company pays into. Its **details** are the name it is held in and its numbers, and its **ending** is how the number ends.
- **Ageing** — what each payee is owed, by how many days past due it is. A **band** is some of those days.
