# Purchasing

Purchasing for effect-biz: what staff ask for, who approves it, whom it is bought of and at what price, what arrived of it, and what a supplier's bill is checked against.

It buys what the [catalogue](../catalogue/README.md) has, on its [suppliers' terms](../catalogue/suppliers.md), or anything staff describe. It keeps no stock and pays no bill: other modules, or the host, do that through events.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides: [requisitions](requisitions.md), [requests for quotation](quotations.md), [purchase orders](orders.md), [receipts and bills](receiving.md), [returns to suppliers](returns.md), [replenishment](replenishment.md), [web APIs](apis.md).

## Example

A kiln that is asked for, approved, ordered, received and matched:

```ts
import { Array, BigDecimal, Effect } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";

const AUD = Currency.make("AUD");
const one = new Quantity.Quantity({
  amount: Decimal.make("1"),
  unit: Quantity.UnitCode.make("EA"),
});

export const buy = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
  const orders = yield* PurchaseOrders.PurchaseOrders;
  const receiving = yield* Receiving.Receiving;

  const { id: supplierId } = yield* parties.create({
    details: new Party.Organisation({ legalName: "Kilns Pty Ltd", tradingNames: [] }),
    roles: ["supplier"],
  });
  const asked = yield* requisitions.create({
    lines: [
      {
        description: "Small kiln",
        quantity: one,
        estimatedPrice: Money.make(Decimal.make("900"), AUD),
        supplierId,
      },
    ],
  });
  yield* requisitions.submit(asked.id); // approved at once, by the policy below

  // One draft for each supplier: here there is one.
  const drafts = yield* orders.createFromRequisition(asked.id);
  const draft = yield* Effect.fromOption(Array.head(drafts));
  yield* orders.submit(draft.id);
  const { id, lines } = yield* orders.send(draft.id);

  yield* receiving.receive(id, {
    reference: "GR-1",
    lines: lines.map((line) => ({ lineId: line.id, quantity: one })),
  });
  const { number, status, lines: matched } = yield* receiving.matchData(id);
  return `${number}: ${status}, ${matched.map(({ toBill }) => BigDecimal.format(toBill))} to bill`;
});

console.log(Effect.isEffect(buy)); // true
```

It says nothing of who keeps the documents. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/purchasing.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## What the host gives

| Port or setting | What it answers |
| --- | --- |
| An [approval policy](../workflow/approvals.md) for `PurchaseRequisition.ENTITY` and one for `PurchaseOrder.ENTITY` | Who approves what. Without one nothing can be submitted (`approval.no-policy`); a rule with no steps approves at once. |
| `./purchasing/ReplenishmentWorkflow`'s `ReplenishmentNeeds` | What a company needs, when a [planning run](replenishment.md) asks. |
| `./purchasing/ReturnedGoods` | Takes what [goes back to a supplier](returns.md#the-goods) out of stock. `ReturnedGoods.layerUntracked` takes nothing. |
| `./purchasing/PurchaseOrderDocuments`' `DeliveryPlaces` | Where a warehouse or a project is, for a [printed order](orders.md#printing). |
| `ExchangeRate` | The rates that quotes in several currencies are compared at. |

Give each company that buys a number sequence for `PurchaseRequisition.documentType`, `PurchaseOrder.documentType`, `RequestForQuotation.documentType` and `PurchaseReturn.documentType`.

## What the host runs

Give these subscribers to the host's `Dispatcher`:

- `PurchasingSubscriber.applyDecisions` takes each approval decision to its requisition or order. **Without it, whatever waits for a person waits for ever.**
- `PurchasingSubscriber.recordLastPrices` keeps what was last paid on the supplier's terms.
- `PurchasingSubscriber.repointMerged` names the survivor on the documents of parties that were merged. The names and addresses on them stay.
- `DropshipSubscriber.requestDropships` and `.shipDropships`, when a supplier ships what [sales](orders.md#from-the-supplier-to-the-customer) sold.
- Whatever you make with `PurchasingSubscriber.recordReceipts`, `.recordBills` and `.recordNeeds`, of the events of your warehouse and your accounts. [Bills](../bills/README.md) brings its own, `BillsSubscriber.recordOrders`, and [payables](../payables/README.md) `PurchasingLink.recordPayments`.

They come with the provider: those named here are `@thomasfosterau/effect-biz-orm`'s.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./purchasing/PurchaseRequisitions` | The `PurchaseRequisitions` service: `create`, the line commands, `submit`, `revise`, `close` and the reads. |
| `./purchasing/RequestsForQuotation` | The `RequestsForQuotation` service: `create`, `send`, `quote`, `compare`, `award` and the rest. |
| `./purchasing/PurchaseOrders` | The `PurchaseOrders` service: `create`, `createFromRequisition`, `submit`, `send`, `amend`, `cancel`, `close` and the rest. |
| `./purchasing/PurchaseOrderDocuments`, `./purchasing/PurchaseOrderDocument` | What an order [prints](orders.md#printing), and the service that gives it. |
| `./purchasing/Receiving` | The `Receiving` service: what arrived, was inspected and billed, `matchData` and `receivedNotBilled`. |
| `./purchasing/PurchaseReturns` | The `PurchaseReturns` service: `create`, `update`, `send`, `cancel` and the reads. |
| `./purchasing/ReturnedGoods` | The port that takes returned goods out of stock. |
| `./purchasing/Replenishment` | The `Replenishment` service: `suggest`, `suggestions`, `accept` and `dismiss`. |
| `./purchasing/ReplenishmentWorkflow` | The workflow of a planning run, and the port that knows what is needed. |
| `./purchasing/PurchaseRequisition`, `./purchasing/RequestForQuotation`, `./purchasing/PurchaseOrder`, `./purchasing/PurchaseReturn`, `./purchasing/Suggestion` | The entities, how their status follows from them, and the commands' inputs. |
| `./purchasing/Document` | What they have in common: destinations, marks and links. |
| `./purchasing/MatchData` | What a bill is matched against, and the lines of the report of what is not billed. |
| `./purchasing/PurchaseRequisitionEvent`, `./purchasing/RequestForQuotationEvent`, `./purchasing/PurchaseOrderEvent`, `./purchasing/PurchaseReturnEvent`, `./purchasing/SuggestionEvent` | The domain events the commands record. |
| `./purchasing/HttpApi` | The services over JSON:API, a group for each. Needs `@thomasfosterau/effect-jsonapi`. |
| `./purchasing/Rpc` | The services over `effect/rpc`, a group for each. |
| `./purchasing/Client` | Typed clients of both, for browsers. Needs `@thomasfosterau/effect-jsonapi`. |

Each service module has its action catalogue (`actions`), and the `make` and `Implementation` of a provider.
