# Bills

Supplier bills and supplier credits: what suppliers charge a company and take off again, with its tax, when it is to be paid, and who approved it.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";

export const enter = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const bills = yield* Bills.Bills;
  const { id: supplierId } = yield* parties.create({
    details: new Party.Organisation({ legalName: "Landlords Pty Ltd", tradingNames: [] }),
    roles: ["supplier"],
  });
  const rent: Bill.CreateInput = {
    supplierId,
    supplierNumber: "INV 7",
    date: CalendarDate.CalendarDate.make("2026-07-01"),
    lines: [
      {
        description: "Rent of the shop, July",
        quantity: new Quantity.Quantity({
          amount: Decimal.make("1"),
          unit: Quantity.UnitCode.make("EA"),
        }),
        unitPrice: Money.make(Decimal.make("1000"), Currency.make("AUD")),
      },
    ],
  };
  const { id } = yield* bills.create(rent);
  // The same bill again, as somebody else typed it.
  const again = yield* Effect.flip(bills.create({ ...rent, supplierNumber: "inv7" }));

  const { number, status, total } = yield* bills.submit(id);
  return `${number}: ${status}, ${BigDecimal.format(total.amount)}; then ${again._tag}`;
});

console.log(Effect.isEffect(enter)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/bills.md) runs this same program.
- **Somewhere else.** The service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Entering a bill

`create` enters a draft of what the supplier sent: their number, their date and their lines. `kind: "credit"` is a credit note, whose amounts are positive too and take off what is owed.

- **Their number** is one bill's alone for that supplier and company, whatever its case and spaces: entering it again is `AlreadyExists`. A bill and a credit note may share a number.
- **The currency** is the one given, or the supplier's [profile](../party/parties.md#trading-terms-profiles)'s, or the company's.
- **The tax** is worked out by the company's [tax codes](../tax/README.md) for purchases, as on the bill's date, or by the code that a line names. `isTaxInclusive` says that the prices have it in them.
- **When it is to be paid** follows from the [payment terms](../payment-terms/README.md) given, or the supplier's. Without any, it is due on its own date.
- **`base`** is what it comes to in the company's base currency, at the exchange rate of its date. The total and the tax of each code are converted, and the amount before tax is the rest, so that it always adds up.

A line says what was charged for: a description, a quantity and a price, and what it comes to where the supplier rounded another way. `accountCategory` says what kind of cost it is.

### For an order

A line that names a line of a [purchase order](../purchasing/orders.md) takes its description, price, discount and tax category from there unless the supplier wrote something else. `part` says what it charges for: the `goods`, counted in the order's unit, or the `freight`.

The order has to be the same supplier's (`bills.other-supplier`), in the bill's currency (`bills.other-currency`) and sent (`bills.order-not-sent`). The caller needs `purchase-receiving:match`. A bill may cover several orders, and an order several bills.

Nothing compares a bill with what was received yet, or tells the order that it was billed: [purchasing's `recordBill`](../purchasing/receiving.md) does that.

## Approval

| Status      | Until                                   | What may be done           |
| ----------- | --------------------------------------- | -------------------------- |
| `draft`     | it is submitted                         | `update`, `submit`, `void` |
| `submitted` | it is approved, or goes back to a draft | `revise`, `void`           |
| `approved`  | it is voided                            | `void`                     |
| `voided`    | for good                                | nothing                    |

`submit` works out the tax and the exchange rate again, and asks the company's [approval policy](../workflow/approvals.md) for `Bill.ENTITY`, by what the bill comes to with its tax. When a rule asks nobody, the bill is approved at once. An approver who rejects it makes it a draft again, and so does `revise`.

`void` takes a bill back at any point. It stays in the list and counts for nothing, and its number may be entered again. An approved bill never changes: void it and enter it again.

## What the host gives

- An approval policy for `Bill.ENTITY` in each company. Without one nothing can be submitted (`approval.no-policy`).
- A number sequence for `Bill.documentType` in each company.
- The services it reads as the caller: `Parties`, `Profiles`, `Receiving`, `Taxes`, `PaymentTerms`, `Approvals` and `ExchangeRates`.
- The provider's subscribers, in its `Dispatcher`: `BillsSubscriber.applyDecisions` takes each approval decision to its bill, and **without it, whatever waits for a person waits for ever**. `BillsSubscriber.repointMerged` names the survivor on the bills of suppliers that were merged.

## Events

`bills.bill.approved` and `bills.bill.voided` say what a bill comes to, when it is due and what of it is for which lines of which orders, so that what keeps the orders and the accounts can follow. `voided` also says whether the bill had been approved, so whether there is anything to undo.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./bills/Bills` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./bills/Bill` | The `Bill` entity, how its status follows from it, and the commands' inputs. |
| `./bills/BillEvent` | The events, and their `auditTrail` list for `AuditTrail.subscriber`. |
| `./bills/HttpApi`, `./bills/Rpc` | The service over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
