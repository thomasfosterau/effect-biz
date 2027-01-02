# `@thomasfosterau/effect-biz/au`

Australia's rules, for core's localisation ports and a host to use. Guide: [`docs/au/`](../../../../docs/au/).

## Boundary

Rules and ports: no entity and no state. Not a domain module, so `scripts/new-module.ts` did not make it.

Imports core's foundation, and the domain modules that it has rules for: `tax`, `ledger`, `invoicing`, `bills`, `payables`, `receivables` and `hr`. `./ActivityStatement`, `./ActivityStatements`, `./Starter` and `./Leave` load those, and what they need, so they stay out of the barrel. `./DirectEntry` loads only the payables port that it fills. **No module imports it**: a neutral module asks a port, and the host provides Australia's answer.

Only rules that a law or a register sets go here: identifiers, addresses, holidays, leave, tax, payroll. A feed from outside, such as a bank's exchange rates, does not: that is a port, which the host fills.

## Invariants

- **A scheme checks the form of a number, never whether it was given to anybody.** `./AbnLookup` is the port for that, and no adapter of it is here.
- **No tax file number in an error, an event, a log line or a fixture** but the published example, `123 456 782`. `Identifier`'s failures name the scheme alone.
- **What fills a localisation port is in `Australia.locale`**, so that a host gets all of it from one layer.
- **Holidays are rules, and a table only for what no rule gives.** A new year's published lists go in `tests/au/locale.test.ts` with their sources; a day that a government declares goes in `DECLARED`. What only a region observes is the host's to add.
- **A rule that changes by date says from when**, and cites its source beside it.
- **Each leave rule is tested by an example that the Fair Work Ombudsman or the state publishes.** Long service leave builds up in hours from the first day, and `LongServiceLeave.owedOnLeaving` says what of it is owed: a rule isn't told why somebody left.
- **A statement never guesses.** A tax code that has no labels is refused, and so is a company that does not report in dollars.
- **What a period's 1A less 1B comes to, before the cents go, is what its documents move the GST accounts by**, on the accruals basis with nothing late. `tests/au/ActivityStatement.test.ts` holds that for generated quarters: a new rule has to keep it. On the cash basis it is the share of each document's GST that is paid.
- **What a settlement brings never changes once it is recorded**: `internal/cashBasis.ts` shares a document out in the order that its settlements were recorded, so that a lodged statement can be worked out again. Never sort them by their own day.
- **On the cash basis, money alone counts.** A credit note set against its own invoice is none.
- **Every figure is the sum of its entries**, each of which names its document.
- **Every purpose that a module posts has an account in `ChartOfAccounts.rules`**, which `tests/au/Starter.test.ts` checks: add a new module's `needs` there, and its accounts to the chart.
- **No account number or holder in an error.** `./DirectEntry` names the payment alone.

## Terms

- **ABN** — Australian Business Number: who a business is to the tax office and its customers.
- **ACN**, **ARBN** — what ASIC registers a company, or a body formed elsewhere, under: here an **ASIC number**.
- **TFN** — tax file number: who a person or an organisation is to the tax office alone.
- **Activity statement** (BAS) — what a business reports to the tax office for a month or a quarter. Its boxes are **labels** (`G1`, `1A`).
- **Adjustment** — a change to the GST of something that an earlier statement had.
- **Input-taxed** — sold without GST, and nothing bought for it can be claimed.
- **BSB** — "Bank State Branch", the six digits that say which bank and branch an account is at.
- **Direct entry** — how banks take many payments in one file, whose layout is called ABA or Cemtext.
