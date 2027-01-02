# GST, the activity statement and the accounts to start with

What an Australian company needs before its first invoice, and the GST figures of each activity statement (BAS) after it. It works on [invoicing](../invoicing/README.md), [bills](../bills/README.md), [tax](../tax/README.md) and the [ledger](../ledger/README.md).

> [!IMPORTANT]
> These are figures, and not advice. Have a tax agent check how your business is set up before you lodge anything.

## Setting a company up

```ts
import { Effect } from "effect";
import * as Starter from "@thomasfosterau/effect-biz/au/Starter";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";

// For the current company. Run it again at any time: it adds only what is missing.
export const start = Starter.setUp.pipe(
  // What the host's modules post to that still has no account.
  Effect.andThen(AccountMappings.AccountMappings.use((mappings) => mappings.readiness())),
);

console.log(Effect.isEffect(start)); // true
```

`Starter.setUpTax` and `Starter.setUpAccounts` do each half alone. A tax code or an account of the company's own that has one of these names for something else is refused (`au.code-in-use`).

## GST codes

| Code | For | Reported at |
| --- | --- | --- |
| `GST` | Most sales | G1, 1A |
| `EXPORT` | Goods sent abroad that are GST-free, without their freight and insurance | G1, G2 |
| `GST-FREE` | Other GST-free sales: basic food, most health and education, services for abroad, an export's freight | G1, G3 |
| `INPUT-TAXED` | Residential rent, interest and other financial supplies | G1 |
| `OUTSIDE-GST` | What is no sale for GST, such as a gift | nowhere |
| `GST-PAID`, `GST-PAID-CAPITAL` | Purchases with GST that is claimed | G11 or G10, and 1B |
| `NO-GST-PAID`, `NO-GST-PAID-CAPITAL` | Purchases without GST in the price | G11 or G10 |
| `NOT-CLAIMED`, `NOT-CLAIMED-CAPITAL` | Purchases for making input-taxed sales. Enter the whole price, with its GST, as the amount | G11 or G10 |
| `OUTSIDE-GST-PAID` | What is no purchase for GST: wages, stamp duty, fines | nowhere |

A line that names no code has GST, unless one of these says otherwise:

- its tax category: `gst-free`, `input-taxed` or `outside-gst`; for a purchase also `capital`, and for an export `service`.
- the customer's tax treatment, `export`, or the supplier's, `not-registered`.

Change the rules in [`TaxSettings`](../tax/README.md#which-code-a-line-gets). `setUpTax` leaves them alone once a company has any.

## Accounts

`ChartOfAccounts.accounts` is a common arrangement for a small business, with accounts for GST, PAYG withholding, superannuation and leave, each in its part of the [cash flow statement](../ledger/README.md#the-cash-flow-statement). No law sets one, so change it as you like. What each module posts is mapped to it, and a line's `accountCategory` picks a closer account: `rent`, `utilities`, `motor-vehicle` and the rest of `ChartOfAccounts.categories`.

Choose `3-1900` as the [retained earnings](../ledger/README.md) account before the first year is closed.

## The activity statement

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as ActivityStatements from "@thomasfosterau/effect-biz/au/ActivityStatements";

export const quarter = Effect.gen(function* () {
  const { figures, net } = yield* ActivityStatements.prepare({
    from: CalendarDate.CalendarDate.make("2026-07-01"),
    to: CalendarDate.CalendarDate.make("2026-09-30"),
  });
  // Each label, in whole dollars, with the documents that it comes from.
  return { net, labels: figures.map(({ label, reported, entries }) => [label, reported, entries]) };
});

console.log(Effect.isEffect(quarter)); // true
```

It works out G1, G2, G3, G10, G11, 1A and 1B. With Simpler BAS, which is usual for a business with a GST turnover under $10 million, you report only G1, 1A and 1B. Cents are left out, as the form asks. Say with `amounts` whether G1 to G11 include GST: they do unless you say `"exclusive"`, and the form asks which.

Nothing is lodged, and nothing else of the form is here, such as PAYG withholding or instalments.

### Which quarter something is in

`prepare` is the accruals basis, which the tax office calls non-cash: an invoice or a bill counts in full on its own day, whether or not it is paid. For a business that reports as it is paid, see [the cash basis](#the-cash-basis).

- What is credited or voided in the same period is taken off the sale or purchase.
- What is credited or voided in a later period is an adjustment of that one. It goes to 1A when more GST is owed and to 1B when less is, and G1 to G11 stay as they are.
- A supplier's credit does not say which bill it is for, so it is always an adjustment, at 1A. What you owe is the same.
- A payment that comes before its invoice should bring all of the sale's GST into the quarter of the payment. On this basis payments are not read, so check what was paid in advance.
- A bill counts only once it is approved. The law lets you claim only with a tax invoice in hand, so don't approve a bill of more than $82.50 without one.

### The cash basis

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as ActivityStatements from "@thomasfosterau/effect-biz/au/ActivityStatements";

export const quarter = ActivityStatements.prepareCash({
  from: CalendarDate.CalendarDate.make("2026-07-01"),
  to: CalendarDate.CalendarDate.make("2026-09-30"),
});

console.log(Effect.isEffect(quarter)); // true
```

It reads what was paid from [receivables](../receivables/README.md) and [payables](../payables/README.md). Each entry names the invoice or the bill, and in `settledBy` what paid it.

- A sale or a purchase counts on the day the money moved. Of one that is paid in part, that part of each of its tax codes counts.
- **A payment that is set against no invoice is in no figure.** It is listed in `unallocated`, whenever it was received: set it against its invoice before you lodge, or work out its GST yourself.
- A credit note set against its own invoice leaves less to pay, and is no figure of its own. One that is paid back, or used for another invoice, counts on that day: it is an adjustment at 1B, unless the invoice was first paid in the same period.
- A payment that bounced is taken off the figures of its own period, and in a later one is an adjustment.
- A supplier's credit counts once it is used, at 1A.
- A sale in another currency is reported at the rate of its invoice, which the tax office lets a business on the cash basis use, if it always does. A bill is claimed at its own rate.
- A bad debt is no adjustment, as its GST was never reported.

Whether a business may use the cash basis, and from when, is for you and your tax agent. Nothing here keeps which one a company uses, and nothing helps with a change from one to the other.

### What comes late

A bill dated in June may be approved in August, after June's statement was lodged. Keep when you lodged each statement, and pass it as `previousLodgedAt` for the next one: the bill is then claimed there, up to four years later, and a late credit note is an adjustment there. An invoice that was issued late is a sale of its own quarter, so it is in no figure: it is listed in `missed`, and you decide how to correct the earlier statement. On the cash basis the same goes for payments that were recorded late.

To see a statement as it was lodged, pass its own time as `lodgedAt`.

### What no document says

Give `adjustments` for a bad debt, private use or anything else that changes GST without an invoice or a bill. On the accruals basis, a customer's debt that is written off, or is 12 months overdue, is one (`decreasing`). So is a bill that you have not paid for 12 months (`increasing`).

### Codes of your own

A statement is refused if it meets a tax code that it does not know (`au.unknown-tax-code`). Say where yours are reported:

```ts
import { Option } from "effect";
import * as GstCodes from "@thomasfosterau/effect-biz/au/GstCodes";

// For the `labels` of `ActivityStatements.prepare`.
const labels: GstCodes.Labels = { ...GstCodes.labels, "GST-FUEL": ["G11"] };

console.log(Option.isSome(GstCodes.reportedAt(labels, "GST-FUEL"))); // true
```

The tax of a code always goes to 1A or 1B.

## Sources

From the Australian Taxation Office, read on 2 January 2027:

- [Sales](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/completing-your-bas-for-gst/complete-your-bas/step-1-sales) and [purchases](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/completing-your-bas-for-gst/complete-your-bas/step-3-purchases): what goes at G1 to G3, and at G10 and G11.
- [GST reporting methods](https://www.ato.gov.au/businesses-and-organisations/preparing-lodging-and-paying/business-activity-statements-bas/goods-and-services-tax-gst/gst-reporting-methods): Simpler BAS and full reporting.
- [Choosing an accounting method](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/accounting-for-gst-in-your-business/choosing-an-accounting-method): which period a sale or a purchase is in.
- [When you can claim a GST credit](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/claiming-gst-credits/when-you-can-claim-a-gst-credit): tax invoices, late claims and the four years.
- [When to make adjustments](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/completing-your-bas-for-gst/making-adjustments-on-your-activity-statements/when-to-make-adjustments): on the cash basis, in the period that the money is paid back, as far as it is.
- [Foreign currency conversion determination 2018](https://www.ato.gov.au/law/view/pdf/ldt/forex2018-001.pdf): which day's rate the cash basis may use.
- [The GST Act](https://www.legislation.gov.au/C2004A00446/2014-01-01/2014-01-01/text/1/epub/OEBPS/document_1/document_1.html), section 21-5, as it was in 2014: no adjustment for a bad debt on the cash basis.
- [How to make adjustments](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/completing-your-bas-for-gst/making-adjustments-on-your-activity-statements/how-to-make-adjustments): 1A for increasing and 1B for decreasing ones.
