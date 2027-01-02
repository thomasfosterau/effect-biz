# `@thomasfosterau/effect-biz/ledger`

The general ledger: a company's chart of accounts, its journals, the trial balance, the financial statements, and the closing of periods and years. Guide: [`docs/ledger/`](../../../../docs/ledger/).

## Boundary

The module is the ledger as an abstract service, and holds no state: the entities, the services that a provider implements, the rules, the web APIs and the contract suite. It imports only core's foundation, effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). Never the modules that post to it: they call `JournalRecorder`.

`packages/orm/src/ledger/` is the provider that stores a ledger, a package of its own. Nothing here may need it.

## Invariants

- **A service is the provider's interface.** Its signature names nothing of how a ledger is kept: no version, no audit fields, no unit of work.
- **`make` validates and authorises**, and a provider does neither.
- **Every call is for the current company.** Another's account or journal is `NotFound`.
- **`./Providers` passes each call to the current company's provider**, and adds nothing to it. It takes finished services, and stores no choice: that is the host's. A new service of a ledger, or a new method, is added there too.
- **Ids and revisions are opaque**, and only the provider that gave one reads anything into it.
- **A rule that is true of every ledger is in `./Rules`** as a pure function, and is a case of the contract in `./Testing`. The contract tests nothing that a provider may do its own way.
- **An event carries ids, dates and codes**, never an amount, a name or what somebody wrote.
- **Debits are equal to credits** in every posted journal, in the company's base currency.
- **A posted journal never changes.** It is taken back by its opposite, once, on the same day or later.
- **Only `JournalRecorder` posts to a control account**, and it is not served over HTTP or RPC.
- **A key records one thing** within a company: recorded again, it gives the journal there is. Nothing says that it joins the caller's transaction.
- **Periods close in order**, so what is closed is one day, and what is locked another. `./Closing` has the rules; nothing posts to a day without asking `checkOpen` or `openDay`.
- **Closing asks `WaitingPostings` first**, in `Periods.make`, so no provider can leave that out. The host answers it.
- **Keys that begin with `ledger/`** are for the ledger's own journals; `JournalRecorder` refuses them.
- **The ledger passes dimensions on.** A line's `dimensions` are kept as they were given, taken back with it, and never checked here: `Balances.byDimension` adds them up, and its rows come to all that was posted.
- **A financial statement is one reading of the ledger**, so that it balances whatever is posted meanwhile. The provider adds up, with the journals that close a year apart, and `internal/statements.ts` does the rest for every provider.
- **A profit and loss and a cash flow statement leave out the journals that close a year**; a balance sheet has them.
- **Every account is in one part of a cash flow statement**, by `Account.cashFlowOf`, so that the parts come to the change in cash. Nothing is cash by default, and no income, expense or equity ever is.
- **An account's kind, and whether it is a group, are fixed.**
- **The account mapping is effect-biz's, not the ledger's**: `AccountMappings` is not among `Providers.Services`, and is one document of a company. A module names its purposes and lists them as `PostingNeeds`; it never falls back to an account of its own choice.
- **`AccountMapping.precedence` never changes order**: which account a rule gives would change with it. A new fact may go anywhere in it.
- **A command added to `Accounts`, `AccountMappings`, `Journals`, `Balances`, `FinancialStatements` or `Periods` is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

## Tests

`tests/ledger/provider.ts` is a small ledger in memory, written on nothing but what the module offers. The contract runs on it whole, on it with less that it can do, and on each as the choice of a company.

## Terms

- **Account** — what a company keeps track of an amount of. Its **kind** is asset, liability, equity, income or expense.
- **Group** — an account that only holds others.
- **Control account** — an account that a module keeps, which nobody posts to by hand.
- **Journal** — an entry in the ledger: lines that debit and credit accounts.
- **Record** — to post, as a module, what happened. **Retract** is to take that back; **reverse** is a person's word for it.
- **Posting** — what a posted journal comes to on one account.
- **Books** — what of a company's ledger is closed, and what it chose about that.
- **Period** — a month of a **fiscal year**. It is open, **closed** (only for those allowed) or **locked** (for nobody).
- **Closing journal** — the one that takes a year's income and expense to **retained earnings**. Its source is a `FiscalYear`.
- **Purpose** — what a module posts to an account for, such as `inventory.stock`. A **rule** of the **account mapping** gives its account, under conditions on the **facts** of what is posted.
- **Dimension** — what a line is told apart by beside its account, such as a cost centre (`DimensionSet`, in the foundation).
- **Trial balance** — what every account comes to at the end of a day.
