# `@thomasfosterau/effect-biz/tax`

A company's tax codes and their rates by date, which code a line gets, and the calculation of tax on a document. Guide: [`docs/tax/`](../../../../docs/tax/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/tax/` is the provider that stores it, and nothing here may need it.

Imports core's foundation, effect-auth (an optional peer of core that this module needs), and what it links to: `ledger` (what accounts tax needs), `party` (a customer's treatment) and `sales` (`TaxEstimates`). None of them imports it. No country's rules or rates are here: they are data that a host sets up.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries ids and the code**, never a name.
- **`Calculation.calculate` is pure**, and gives a document whose prices include tax the same net, tax and gross as the same document without, by either basis and any rounding mode. `tests/tax/Calculation.test.ts` holds that for generated documents: a new rule has to keep it.
- **Lines add up** to each code's tax, and codes to the document's. By document, a line's tax is what it adds to the rounded tax of the lines before it of its code.
- **`Conversion.convert` is pure**, and its net and tax add up to its gross, its lines to the net and its codes to the tax, in any currency. Invoices and bills post what it gives.
- **`Crediting.credit` is pure**, and the credits of a document never come to more than it, and to exactly it once all is credited, in any currency and whichever of them are voided. `tests/tax/Crediting.test.ts` holds that for generated documents.
- **A rate is of the document's day**, never of today.
- **Nothing is taxed by default.** A line without a code is `tax.no-code`, except in an estimate, which is `None`.
- **Never a fallback account.** `TaxAccounts` says what to ask the account mapping for, and whatever posts asks it.
- **A method added to a service goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Tax code** — how some of what a company sells or buys is taxed: a **use**, a **kind** and its rates by date.
- **Tax category** — what a product is to the tax rules (`fresh-food`). The catalogue has it, and a rule may ask for it.
- **Tax treatment** — what a customer or supplier is to them (`export`). Their profile has it, and a rule may ask for it.
- **Rule** — which code a line gets that names none.
- **Basis** — what tax is rounded for: each line, or the document.
