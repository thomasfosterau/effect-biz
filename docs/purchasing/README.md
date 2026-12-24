# Purchasing

Purchasing for effect-biz: what staff ask for, who approves it, whom it is bought of and at what price, what arrived of it, and what a supplier's bill is checked against.

It buys what the [catalogue](../catalogue/README.md) has, on its [suppliers' terms](../catalogue/suppliers.md), or anything staff describe. It keeps no stock and pays no bill: other modules, or the host, do that through events.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides: [requisitions](requisitions.md), [requests for quotation](quotations.md), [purchase orders](orders.md), [receipts and bills](receiving.md), [replenishment](replenishment.md), [storage and web APIs](storage-and-apis.md).

## Example

A kiln that is asked for, approved, ordered, received and matched:

```ts
import { Array as Arr, BigDecimal, Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as SupplierProductRepository from "@thomasfosterau/effect-biz/catalogue/SupplierProductRepository";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderRepository";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseRequisitionRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionRepository";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as ApprovalPolicyRepository from "@thomasfosterau/effect-biz/workflow/ApprovalPolicyRepository";
import * as ApprovalRequestRepository from "@thomasfosterau/effect-biz/workflow/ApprovalRequestRepository";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as DelegationRepository from "@thomasfosterau/effect-biz/workflow/DelegationRepository";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";

const AUD = Currency.make("AUD");
const one = new Quantity.Quantity({
  amount: Decimal.make("1"),
  unit: Quantity.UnitCode.make("EA"),
});

const buy = Effect.gen(function* () {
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
  const draft = yield* Effect.fromOption(Arr.head(drafts));
  yield* orders.submit(draft.id);
  const { id, lines } = yield* orders.send(draft.id);

  yield* receiving.receive(id, {
    reference: "GR-1",
    lines: lines.map((line) => ({ lineId: line.id, quantity: one })),
  });
  const { number, status, lines: matched } = yield* receiving.matchData(id);
  return `${number}: ${status}, ${matched.map(({ toBill }) => BigDecimal.format(toBill))} to bill`;
});

const program = Effect.gen(function* () {
  const { id: companyId } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  // A company numbers its documents, and says who approves them, once: when it is set up.
  const policies = yield* ApprovalPolicies.ApprovalPolicies;
  const documents = [
    [PurchaseRequisition.documentType, "PR-{#}", PurchaseRequisition.ENTITY],
    [PurchaseOrder.documentType, "PO-{#}", PurchaseOrder.ENTITY],
  ] as const;
  for (const [documentType, pattern, entity] of documents) {
    yield* NumberSequence.define({
      companyId,
      documentType,
      pattern: NumberSequence.Pattern.make(pattern),
    });
    yield* policies
      .create({ documentType: entity, rules: [{ name: "anything", steps: [] }] })
      .pipe(Tenancy.withCompany(companyId));
  }
  return yield* Tenancy.withCompany(buy, companyId);
});

const stores = Layer.mergeAll(
  NumberSequence.layerMemory.pipe(Layer.provideMerge(Company.layerMemory)),
  PartyRepository.layerMemory,
  ProfileRepository.layerMemory,
  ProductRepository.layerMemory,
  UnitRepository.layerMemory,
  SupplierProductRepository.layerMemory,
  ApprovalPolicyRepository.layerMemory,
  ApprovalRequestRepository.layerMemory,
  DelegationRepository.layerMemory,
  PurchaseRequisitionRepository.layerMemory,
  PurchaseOrderRepository.layerMemory,
);

const layer = Layer.mergeAll(
  PurchaseRequisitions.layer,
  PurchaseOrders.layer,
  Receiving.layer,
).pipe(
  Layer.provideMerge(Layer.mergeAll(Parties.layer, ApprovalPolicies.layer, Approvals.layer)),
  Layer.provide([
    OrgChart.layerStatic({ managers: [], heads: {} }),
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(stores),
  Layer.provideMerge(UnitOfWork.layerMemory),
  Layer.provideMerge(Localisation.layerDefault),
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // PO-0001: received, 1 to bill
```

## What the host gives

| Port or setting | What it answers |
| --- | --- |
| An [approval policy](../workflow/approvals.md) for `PurchaseRequisition.ENTITY` and one for `PurchaseOrder.ENTITY` | Who approves what. Without one nothing can be submitted (`approval.no-policy`); a rule with no steps approves at once. |
| `./purchasing/ReplenishmentWorkflow`'s `ReplenishmentNeeds` | What a company needs, when a [planning run](replenishment.md) asks. |
| `ExchangeRate` | The rates that quotes in several currencies are compared at. |

Give each company that buys a number sequence for `PurchaseRequisition.documentType`, `PurchaseOrder.documentType` and `RequestForQuotation.documentType`.

## What the host runs

Give these subscribers to the host's `Dispatcher`:

- `PurchasingSubscriber.applyDecisions` takes each approval decision to its requisition or order. **Without it, whatever waits for a person waits for ever.**
- `PurchasingSubscriber.recordLastPrices` keeps what was last paid on the supplier's terms.
- `PurchasingSubscriber.repointMerged` names the survivor on the documents of parties that were merged. The names and addresses on them stay.
- `DropshipSubscriber.requestDropships` and `.shipDropships`, when a supplier ships what [sales](orders.md#from-the-supplier-to-the-customer) sold.
- Whatever you make with `PurchasingSubscriber.recordReceipts`, `.recordBills` and `.recordNeeds`, of the events of your warehouse and your accounts.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./purchasing/PurchaseRequisitions` | The `PurchaseRequisitions` service: `create`, the line commands, `submit`, `revise`, `close` and the reads; its action catalogue and `layer`. |
| `./purchasing/RequestsForQuotation` | The `RequestsForQuotation` service: `create`, `send`, `quote`, `compare`, `award` and the rest; its action catalogue and `layer`. |
| `./purchasing/PurchaseOrders` | The `PurchaseOrders` service: `create`, `createFromRequisition`, `submit`, `send`, `amend`, `cancel`, `close` and the rest; its action catalogue and `layer`. |
| `./purchasing/Receiving` | The `Receiving` service: what arrived, was inspected and billed, `matchData` and `receivedNotBilled`; its action catalogue and `layer`. |
| `./purchasing/Replenishment` | The `Replenishment` service: `suggest`, `suggestions`, `accept` and `dismiss`; its action catalogue and `layer`. |
| `./purchasing/ReplenishmentWorkflow` | The workflow of a planning run, and the port that knows what is needed. |
| `./purchasing/PurchaseRequisition`, `./purchasing/RequestForQuotation`, `./purchasing/PurchaseOrder`, `./purchasing/Suggestion` | The entities, how their status follows from them, and the commands' inputs. |
| `./purchasing/Document` | What they have in common: destinations, marks and links. |
| `./purchasing/MatchData` | What a bill is matched against, and the lines of the report of what is not billed. |
| `./purchasing/PurchasingSubscriber`, `./purchasing/DropshipSubscriber` | The subscribers. The second loads the sales module, so it is not in the barrel. |
| `./purchasing/PurchaseRequisitionEvent`, `./purchasing/RequestForQuotationEvent`, `./purchasing/PurchaseOrderEvent`, `./purchasing/SuggestionEvent` | The domain events the commands record. |
| `./purchasing/PurchaseRequisitionRepository`, `./purchasing/RequestForQuotationRepository`, `./purchasing/PurchaseOrderRepository`, `./purchasing/SuggestionRepository` | The persistence ports, each with a `layerMemory`. |
| `./purchasing/Sql` | The repositories over Postgres, SQLite and Cloudflare D1: the tables' migrations (`module`) and `layer`. |
| `./purchasing/HttpApi` | The services over JSON:API, a group for each. Needs `@thomasfosterau/effect-jsonapi`. |
| `./purchasing/Rpc` | The services over `effect/rpc`, a group for each. |
