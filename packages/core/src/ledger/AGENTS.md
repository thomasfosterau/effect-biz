# `@thomasfosterau/effect-biz/ledger`

The general ledger: a company's chart of accounts, its journals, and the trial balance. Guide: [`docs/ledger/`](../../../../docs/ledger/).

## Boundary

Imports only core's foundation, the SQL module (from `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). Never the modules that post to it: they call `Journals.record`.

## Invariants

- **An event carries ids, dates and codes**, never an amount, a name or what somebody wrote.
- **Debits are equal to credits** in every posted journal, in the company's base currency. `checkEntry` in `Journals` is the only way in.
- **A posted journal never changes.** It is taken back by its opposite, once, on the same day or later.
- **Only `record` and `retract` post to a control account**, and neither is served over HTTP or RPC.
- **A key records one thing** within a company: recorded again, it gives the journal there is.
- **No balance is stored.** Each is added up from what was posted, in integer minor units, and the unit of work writes a journal's postings with it.
- **An account's kind, and whether it is a group, are fixed.** None that was posted to is deleted.
- **One journal is numbered in a unit of work.**
- **Each repository's `matches` defines `find`.** `./Sql` must agree: a condition is added to both, and to the suites.
- **The tables change only by a new migration** in `./Sql`'s `module`, never by an edit to one that has been released. Their columns are in `internal/tables.ts`.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

## Terms

- **Account** — what a company keeps track of an amount of. Its **kind** is asset, liability, equity, income or expense.
- **Group** — an account that only holds others.
- **Control account** — an account that a module keeps, which nobody posts to by hand.
- **Journal** — an entry in the ledger: lines that debit and credit accounts.
- **Record** — to post, as a module, what happened. **Retract** is to take that back; **reverse** is a person's word for it.
- **Posting** — what a posted journal comes to on one account.
- **Trial balance** — what every account comes to at the end of a day.
