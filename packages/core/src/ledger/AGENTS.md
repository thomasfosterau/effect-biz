# `@thomasfosterau/effect-biz/ledger`

The general ledger: a company's chart of accounts, its journals, and the trial balance. Guide: [`docs/ledger/`](../../../../docs/ledger/).

## Boundary

The module is the ledger as an abstract service, and holds no state: the entities, the services that a provider implements, the rules, the web APIs and the contract suite. It imports only core's foundation, effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). Never the modules that post to it: they call `JournalRecorder`.

`orm/` is a provider, which stores the ledger. It imports the rest of the module, the SQL module (from `orm/Sql` alone) and core's repositories; **nothing outside `orm/` imports it**. It is to be a package of its own.

## Invariants

- **A service is the provider's interface.** Its signature names nothing of how a ledger is kept: no version, no audit fields, no unit of work.
- **`make` validates and authorises**, and a provider does neither.
- **Every call is for the current company.** Another's account or journal is `NotFound`.
- **Ids and revisions are opaque**, and only the provider that gave one reads anything into it.
- **A rule that is true of every ledger is in `./Rules`** as a pure function, and is a case of the contract in `./Testing`. The contract tests nothing that a provider may do its own way.
- **An event carries ids, dates and codes**, never an amount, a name or what somebody wrote.
- **Debits are equal to credits** in every posted journal, in the company's base currency.
- **A posted journal never changes.** It is taken back by its opposite, once, on the same day or later.
- **Only `JournalRecorder` posts to a control account**, and it is not served over HTTP or RPC.
- **A key records one thing** within a company: recorded again, it gives the journal there is. Nothing says that it joins the caller's transaction.
- **An account's kind, and whether it is a group, are fixed.**
- **A command added to `Accounts`, `Journals` or `Balances` is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

### In `orm/`

- **`checkEntry` in `internal/journals.ts` is the only way in** for a posted journal.
- **No balance is stored.** Each is added up from what was posted, in integer minor units, and the unit of work writes a journal's postings with it.
- **No account that was posted to is deleted.**
- **One journal is numbered in a unit of work.**
- **A row's id is a UUIDv7**, and any other id is not looked up: Postgres would refuse it.
- **Each repository's `matches` defines `find`.** `Sql` must agree: a condition is added to both, and to the suites.
- **The tables change only by a new migration** in `Sql`'s `module`, never by an edit to one that has been released. Their columns are in `internal/tables.ts`.

## Terms

- **Account** — what a company keeps track of an amount of. Its **kind** is asset, liability, equity, income or expense.
- **Group** — an account that only holds others.
- **Control account** — an account that a module keeps, which nobody posts to by hand.
- **Journal** — an entry in the ledger: lines that debit and credit accounts.
- **Record** — to post, as a module, what happened. **Retract** is to take that back; **reverse** is a person's word for it.
- **Posting** — what a posted journal comes to on one account.
- **Trial balance** — what every account comes to at the end of a day.
