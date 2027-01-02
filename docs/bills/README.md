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

`create` enters a draft of what the supplier sent: their number, their date and their lines. `kind: "credit"` is a credit note, whose amounts are positive too and take off what is owed. `returnId` names the [return to the supplier](../purchasing/returns.md) that it is for, if any.

- **Their number** is one bill's alone for that supplier and company, whatever its case and spaces: entering it again is `AlreadyExists`. A bill and a credit note may share a number.
- **The currency** is the one given, or the supplier's [profile](../party/parties.md#trading-terms-profiles)'s, or the company's.
- **The tax** is worked out by the company's [tax codes](../tax/README.md) for purchases, as on the bill's date, or by the code that a line names. `isTaxInclusive` says that the prices have it in them.
- **When it is to be paid** follows from the [payment terms](../payment-terms/README.md) given, or the supplier's. Without any, it is due on its own date.
- **`base`** is what it comes to in the company's base currency, at the exchange rate of its date. The total and the tax of each code are converted, and the amount before tax is the rest, so that it always adds up.

A line says what was charged for: a description, a quantity and a price, and what it comes to where the supplier rounded another way. `accountCategory` says what kind of cost it is. `dimensions` say what else its figures are told apart by, such as its cost centre or its project, which [the ledger](ledger.md) posts it with. Nothing here checks them.

### For an order

A line that names a line of a [purchase order](../purchasing/orders.md) takes its description, price, discount, tax category and dimensions from there unless the supplier wrote something else. `part` says what it charges for: the `goods`, counted in the order's unit, or the `freight`.

The order has to be the same supplier's (`bills.other-supplier`), in the bill's currency (`bills.other-currency`) and sent (`bills.order-not-sent`). The caller needs `purchase-receiving:match`. A bill may cover several orders, and an order several bills.

## Matching

`submit` compares a bill with the orders it is for: a three-way match of what was ordered, accepted and billed. A bill that passes is approved at once, and nobody is asked. Otherwise `mismatches` says what is off, for the approver to see:

| Reason     | What is off                                                          |
| ---------- | -------------------------------------------------------------------- |
| `no-order` | A line is for nothing that was ordered                               |
| `quantity` | With what was billed before, more is billed than was accepted        |
| `price`    | One costs more than the order says, with its discount off            |
| `freight`  | With what was billed before, the freight is more than the order says |

Less than was agreed is never off, and neither is a difference of less than a cent a line, which is rounding.

A company that has chosen nothing lets through nothing else. `BillSettings.configure` sets how far off a bill may be: a percentage for the `quantity`, one for the `price` and the freight, and an `amount` in the base currency that a line may always cost more.

```ts
import { Effect } from "effect";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";

// Two per cent dearer is fine, and so is anything up to five dollars.
export const configured = BillSettings.BillSettings.use((settings) =>
  settings.configure({
    price: new Percentage.Percentage({ value: Decimal.make("2") }),
    amount: Decimal.make("5"),
  }),
);

console.log(Effect.isEffect(configured)); // true
```

Each bill is matched to what the approved ones left, also when several are submitted at once. An approved credit note gives back what may be billed, as voiding a bill does.

A credit note that names a return is matched to that return instead, within the same tolerances:

| Reason     | What is off                                                     |
| ---------- | --------------------------------------------------------------- |
| `no-order` | A line is for nothing that went back                            |
| `quantity` | With other approved credit notes, it is for more than went back |
| `price`    | One is credited for less than it cost on the order              |

Crediting some of a return, or more for it, is never off. The return has to be of an order that the lines name (`NotFound`), sent, and one that the supplier credits rather than replaces (`bills.return-replaced`). A credit note that names no return is matched to nothing.

`BillsSubscriber.recordOrders` tells each order what its approved bills have of its goods, and each return what was credited of it, so that [what was received and not billed](../purchasing/receiving.md) goes down. Don't record those bills with `Receiving.recordBill` as well: they would count twice.

## Approval

| Status      | Until                                   | What may be done           |
| ----------- | --------------------------------------- | -------------------------- |
| `draft`     | it is submitted                         | `update`, `submit`, `void` |
| `submitted` | it is approved, or goes back to a draft | `revise`, `void`           |
| `approved`  | it is voided                            | `dispute`, `void`          |
| `voided`    | for good                                | nothing                    |

`submit` works out the tax and the exchange rate again, and [matches](#matching) the bill. What is off goes to the company's [approval policy](../workflow/approvals.md) for `Bill.ENTITY`, by what the bill comes to with its tax, and so does a credit note that names no return. When a rule asks nobody, the bill is approved at once. An approver who rejects it makes it a draft again, and so does `revise`.

`void` takes a bill back at any point. It stays in the list and counts for nothing, and its number may be entered again. An approved bill never changes: void it and enter it again.

### Disputes

`dispute` says that the company contests an approved bill, and why: the supplier sent the wrong goods, or has promised a credit note. It stays approved, and in the ledger, and its `disputed` says since when and who said so. Whatever pays bills is to leave it alone meanwhile, and `find({ isDisputed: true })` lists them.

`endDispute` is for a bill that turned out to be right, or was put right by a credit note. Voiding a bill that was wrong ends its dispute too.

## In the ledger

`LedgerLink` posts what the supplier is owed, what was charged and the tax on it, once a bill is approved, and takes it back when it is voided. Goods that were received and billed leave nothing received and not billed. See [Bills in the ledger](ledger.md).

## What the host gives

- An approval policy for `Bill.ENTITY` in each company. Without one only a bill that matches its orders can be submitted (`approval.no-policy`).
- A number sequence for `Bill.documentType` in each company.
- The services it reads as the caller: `Parties`, `Profiles`, `Receiving`, `Taxes`, `PaymentTerms`, `Approvals` and `ExchangeRates`.
- The provider's subscribers, in its `Dispatcher`: `BillsSubscriber.applyDecisions` takes each approval decision to its bill, and **without it, whatever waits for a person waits for ever**. `BillsSubscriber.recordOrders` tells the orders what was billed of them. `BillsSubscriber.repointMerged` names the survivor on the bills of suppliers that were merged.

## Events

`bills.bill.approved` and `bills.bill.voided` say what a bill comes to, when it is due and what of it is for which lines of which orders, so that what keeps the orders and the accounts can follow. [Payables](../payables/README.md) make of them what is owed, and how late it is. `voided` also says whether the bill had been approved, so whether there is anything to undo. `bills.bill.disputed` and `bills.bill.dispute-resolved` say when a bill is not to be paid, and when it is again; a disputed bill that is voided says only `voided`. `bills.goods.varied` says that goods turned out to be billed for more or less than they came at.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./bills/Bills` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./bills/Bill` | The `Bill` entity, how its status follows from it, and the commands' inputs. |
| `./bills/BillSettings` | The service of a company's settings, as `./bills/Bills` is of its bills. |
| `./bills/Settings`, `./bills/SettingsEvent` | What a company has chosen, and the event that says it changed. |
| `./bills/Matching` | What is off of a bill, and how far off it may be, as pure rules. |
| `./bills/BillEvent` | The events, and their `auditTrail` list for `AuditTrail.subscriber`. |
| `./bills/LedgerLink` | Bills, posted to the [ledger](ledger.md). |
| `./bills/ClearingEvent` | The event that says what goods were billed for beside what they came at. |
| `./bills/HttpApi`, `./bills/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
