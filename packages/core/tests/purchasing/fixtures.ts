import { expect } from "vite-plus/test";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as SalesOrderRepository from "@thomasfosterau/effect-biz/sales/SalesOrderRepository";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as QuotationRepository from "@thomasfosterau/effect-biz/sales/QuotationRepository";
import type * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import type * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as ApprovalPolicyRepository from "@thomasfosterau/effect-biz/workflow/ApprovalPolicyRepository";
import * as ApprovalRequestRepository from "@thomasfosterau/effect-biz/workflow/ApprovalRequestRepository";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as DelegationRepository from "@thomasfosterau/effect-biz/workflow/DelegationRepository";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderRepository";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseRequisitionRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionRepository";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as PurchasingSubscriber from "@thomasfosterau/effect-biz/purchasing/PurchasingSubscriber";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as RequestForQuotationRepository from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationRepository";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as SuggestionRepository from "@thomasfosterau/effect-biz/purchasing/SuggestionRepository";
import * as Catalogue from "../catalogue/fixtures.ts";
import * as Sales from "../sales/fixtures.ts";

export {
  AUD,
  day,
  decimal,
  money,
  newProduct,
  percent,
  quantity,
  show,
  unit,
} from "../catalogue/fixtures.ts";
export { amountOf, handleAll, refusalOf, takeEvents } from "../sales/fixtures.ts";
const { AUD, decimal, money } = Catalogue;

/** An extension of the host's. */
export const Project = Extension.make({
  entity: PurchaseOrder.ENTITY,
  namespace: "acme.project",
  schema: Schema.Struct({ code: Schema.String }),
});

const purchasing = [
  PurchaseRequisitions.actions,
  PurchaseOrders.actions,
  Receiving.actions,
  RequestsForQuotation.actions,
  Replenishment.actions,
];

const catalogues: Authorization.ModelOptions["catalogues"] = [
  Parties.actions,
  Profiles.customerActions,
  Profiles.supplierActions,
  Units.actions,
  Products.actions,
  SupplierProducts.actions,
  PriceLists.actions,
  PriceListItems.actions,
  DiscountRules.actions,
  Pricing.actions,
  SalesOrders.actions,
  ApprovalPolicies.actions,
  Approvals.actions,
  ...purchasing,
];

const { eq, isType } = Auth.Policy;
const user = (name: string) => eq(Auth.Entity.ref("User", name));

/** Every action of a service, but for those named. */
const but = (
  { ids }: { readonly ids: ReadonlyArray<string> },
  denied: ReadonlyArray<string>,
): ReadonlyArray<string> => Arr.difference(ids, denied);

/** Ana does everything, Bo decides, and Lee asks for things and orders none. */
const policiesFor = (all: typeof catalogues) => [
  ...Arr.map(Arr.dedupe(Arr.map(all, ({ entityType }) => entityType)), (entityType) =>
    Auth.Policy.permit({
      id: `ana-manages-${entityType}`,
      principal: user("ana"),
      resource: isType(entityType),
    }),
  ),
  Auth.Policy.permit({
    id: "bo-decides",
    principal: user("bo"),
    resource: isType(Approvals.actions.entityType),
  }),
  ...Arr.map(
    [
      PurchaseRequisitions.actions.entityType,
      Approvals.actions.entityType,
      Replenishment.actions.entityType,
    ],
    (entityType) =>
      Auth.Policy.permit({
        id: `lee-asks-${entityType}`,
        principal: user("lee"),
        resource: isType(entityType),
      }),
  ),
  ...Arr.map(but(PurchaseOrders.actions, ["purchase-order:create"]), (id) =>
    Auth.Policy.permit({
      id: `lee-${id}`,
      principal: user("lee"),
      action: eq(Auth.Entity.ref("Action", id)),
      resource: isType(PurchaseOrder.ENTITY),
    }),
  ),
];

/** Where a suite keeps its data. */
export type Stores =
  | Catalogue.Stores
  | Company.CompanyRepository
  | NumberSequence.NumberSequences
  | NumberSequence.SequenceDefinitions
  | QuotationRepository.QuotationRepository
  | SalesOrderRepository.SalesOrderRepository
  | ApprovalPolicyRepository.ApprovalPolicyRepository
  | ApprovalRequestRepository.ApprovalRequestRepository
  | DelegationRepository.DelegationRepository
  | PurchaseRequisitionRepository.PurchaseRequisitionRepository
  | PurchaseOrderRepository.PurchaseOrderRepository
  | RequestForQuotationRepository.RequestForQuotationRepository
  | SuggestionRepository.SuggestionRepository;

/**
 * The purchasing services over `stores`, with everything beneath them exposed,
 * where Ana may also do what `more` names, and the policies of `others` hold.
 */
export const servicesWith = <Others, E>(
  stores: Layer.Layer<Stores | Others, E>,
  more: typeof catalogues,
  others: ReadonlyArray<Auth.Policy.DeclarativePolicy> = [],
) =>
  Layer.mergeAll(
    PurchaseRequisitions.layer,
    PurchaseOrders.layer,
    Receiving.layer,
    RequestsForQuotation.layer,
    Replenishment.layer,
    SalesOrders.layer,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Units.layer,
        Products.layer,
        SupplierProducts.layer,
        Kits.layer,
        PriceLists.layer,
        PriceListItems.layer,
        DiscountRules.layer,
        Pricing.layer({ rounding: "half-from-zero" }),
        Parties.layer,
        Profiles.layer,
        ApprovalPolicies.layer,
        Approvals.layer,
      ),
    ),
    Layer.provideMerge(Sales.ports),
    Layer.provideMerge(
      Layer.orDie(
        Auth.Authorizer.Authorizer.layer({
          policies: [...policiesFor([...catalogues, ...more]), ...others],
          model: Authorization.model({
            principals: ["User", Auth.System.entityType],
            catalogues: [...catalogues, ...more],
          }),
        }),
      ),
    ),
    Layer.provideMerge(OrgChart.layerStatic({ managers: [], heads: {} })),
    Layer.provide(
      ProductCosts.layerSuppliers(new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 })),
    ),
    Layer.provideMerge(ExchangeRate.layer(Sales.rates)),
    Layer.provide(InventoryUsage.layerNone),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provideMerge(Extension.layer([Project])),
  );

/** The purchasing services over `stores`, with everything beneath them exposed. */
export const servicesOver = <E>(stores: Layer.Layer<Stores, E>) =>
  servicesWith<never, E>(stores, []);

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** Everything in memory. */
export const storesMemory = Layer.mergeAll(
  PurchaseRequisitionRepository.layerMemory,
  PurchaseOrderRepository.layerMemory,
  RequestForQuotationRepository.layerMemory,
  SuggestionRepository.layerMemory,
  ApprovalPolicyRepository.layerMemory,
  ApprovalRequestRepository.layerMemory,
  DelegationRepository.layerMemory,
  QuotationRepository.layerMemory,
  SalesOrderRepository.layerMemory,
  NumberSequence.layerMemory,
).pipe(Layer.provideMerge(Layer.merge(Company.layerMemory, Catalogue.storesMemory)));

/** The documents that are numbered, with the letters their numbers begin with. */
export const documents: typeof Sales.numbered = [
  ...Sales.numbered,
  ["PR", PurchaseRequisition.documentType],
  ["PO", PurchaseOrder.documentType],
  ["RFQ", RequestForQuotation.documentType],
];

/** Runs a case as Ana, for a new company. */
export const inCompany = Sales.inCompanyWith(documents);

/** Runs part of a case as another user. */
export const as =
  (name: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Tenancy.currentCompany, (id) => Sales.asIn(name, id)(self));

/** The warehouse in Sydney. */
export const sydney: Document.Destination = { _tag: "Warehouse", warehouseId: "SYD" };

/** A supplier with the terms the company buys on, if any. */
export const newSupplier = Effect.fnUntraced(function* (
  legalName: string,
  profile: Profile.SupplierInput = {},
) {
  const profiles = yield* Profiles.Profiles;
  const id = yield* Catalogue.newSupplier(legalName);
  yield* profiles.setSupplierProfile(yield* Tenancy.currentCompany, id, profile);
  return id;
});

/** A supplier's terms for a variant, at one price. */
export const sells = (
  supplierId: Party.PartyId,
  { variantId }: { readonly variantId: Product.VariantId },
  price: string,
  input: Partial<SupplierProduct.CreateInput> = {},
) =>
  SupplierProducts.SupplierProducts.use((terms) =>
    terms.create({
      supplierId,
      variantId,
      prices: [{ price: money(price), validity: { from: Catalogue.day("1960-01-01") } }],
      ...input,
    }),
  );

const account = (id: string): Account.Account => ({ type: "User", id });

const byBo: ApprovalPolicy.Step = {
  name: "Bo",
  approvers: { kind: "accounts", mode: "any", accounts: [account("bo")] },
};

/** Has Bo approve every requisition or order that comes to a sum or more, and nobody the rest. */
export const boApproves = (documentType: string, from: string) =>
  ApprovalPolicies.ApprovalPolicies.use((approvals) =>
    approvals.create({
      documentType,
      rules: [
        { name: "large", when: { amount: { currency: AUD, from: decimal(from) } }, steps: [byBo] },
        { name: "small", steps: [] },
      ],
    }),
  );

/**
 * A mug that Clay sells at 4 dollars and Kiln at 5, and nibs that Clay sells
 * at 24 dollars a dozen. Bo approves whatever comes to 1000 dollars.
 */
export const newRange = Effect.fnUntraced(function* () {
  yield* boApproves(PurchaseRequisition.ENTITY, "1000");
  yield* boApproves(PurchaseOrder.ENTITY, "1000");
  const clay = yield* newSupplier("Clay Pty Ltd", { leadTimeDays: 7 });
  const kiln = yield* newSupplier("Kiln Pty Ltd", { leadTimeDays: 3 });
  const mug = yield* Catalogue.newProduct("Mug", { taxCategory: "gst" });
  const nib = yield* Catalogue.newProduct("Nib");
  yield* sells(clay, mug, "4", { isPreferred: true, supplierSku: "CL-MUG" });
  yield* sells(kiln, mug, "5");
  yield* sells(clay, nib, "24", { unit: Catalogue.unit("DZN"), leadTimeDays: 10 });
  return { clay, kiln, mug, nib };
});

/** A line for some of a variant. */
export const lineFor = (
  { variantId }: { readonly variantId: Product.VariantId },
  amount = "1",
  code = "EA",
) => ({ variantId, quantity: Catalogue.quantity(amount, code) });

/** Hours of work that the catalogue does not have. */
export const hoursOf = (amount: string, price = "95") => ({
  description: "Installation",
  quantity: Catalogue.quantity(amount, "HUR"),
  unitPrice: money(price),
});

/** Something that waits for approval. */
interface Waiting {
  readonly submission: Option.Option<Pick<Document.Submission, "requestId">>;
}

/** Gives Bo's decision on whatever a document waits for. */
export const rule = Effect.fnUntraced(function* (
  { submission }: Waiting,
  outcome: "approve" | "reject",
) {
  const approvals = yield* Approvals.Approvals;
  const { requestId } = Option.getOrElse(submission, () =>
    expect.unreachable("Nothing waits for approval"),
  );
  return yield* (
    outcome === "approve"
      ? approvals.approve(requestId)
      : approvals.reject(requestId, { reason: "Too dear" })
  ).pipe(as("bo"));
});

/** Gives Bo's decision, and has it take effect. */
export const decide = (waiting: Waiting, outcome: "approve" | "reject") =>
  Effect.andThen(
    rule(waiting, outcome),
    Effect.flatMap(PurchasingSubscriber.applyDecisions, Sales.handleAll),
  );

/** The first of some. */
export const first = <A>(found: ReadonlyArray<A>): A => at({ lines: found }, 0);

/** A line of a document by its place. */
export const at = <L>({ lines }: { readonly lines: ReadonlyArray<L> }, index: number): L =>
  Option.getOrElse(Arr.get(lines, index), () => expect.unreachable(`There is no line ${index}`));

/** An order of the supplier for the Sydney warehouse, sent to them. */
export const sentOrder = Effect.fnUntraced(function* (
  supplierId: Party.PartyId,
  lines: ReadonlyArray<PurchaseOrder.LineInput>,
  input: Partial<PurchaseOrder.CreateInput> = {},
) {
  const orders = yield* PurchaseOrders.PurchaseOrders;
  const { id } = yield* orders.create({ supplierId, deliverTo: sydney, lines, ...input });
  yield* orders.submit(id);
  return yield* orders.send(id);
});
