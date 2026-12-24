/** Writes requisitions and orders together: what the module's services and subscribers share. */

import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Audit from "../../Audit.js";
import * as Company from "../../Company.js";
import * as EventRecorder from "../../EventRecorder.js";
import * as Extension from "../../Extension.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as Parties from "../../party/Parties.js";
import type * as Party from "../../party/Party.js";
import * as Tenancy from "../../Tenancy.js";
import * as UnitOfWork from "../../UnitOfWork.js";
import type * as ApprovalPolicy from "../../workflow/ApprovalPolicy.js";
import type * as ApprovalRequest from "../../workflow/ApprovalRequest.js";
import * as Approvals from "../../workflow/Approvals.js";
import * as Document from "../Document.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseOrderEvent from "../PurchaseOrderEvent.js";
import * as PurchaseOrderRepository from "../PurchaseOrderRepository.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseRequisitionEvent from "../PurchaseRequisitionEvent.js";
import * as PurchaseRequisitionRepository from "../PurchaseRequisitionRepository.js";
import * as Drafting from "./drafting.js";
import * as Orders from "./orders.js";
import * as Requisitions from "./requisitions.js";
import { type Decided, documents, happened, todayAt } from "./service.js";

/** Changes a stored document of a company, in one unit of work. */
export const changer =
  <A extends Audit.Audited & { readonly companyId: Tenancy.CompanyId }, K extends A["id"] & string>(
    store: ReturnType<typeof documents<A, K>>,
    companies: Company.CompanyRepository["Service"],
    unitOfWork: UnitOfWork.UnitOfWork["Service"],
  ) =>
  <E, R>(
    load: Effect.Effect<A, Effect.Error<ReturnType<typeof store.load>>, Tenancy.TenantContext>,
    decide: (current: A, company: Company.Company) => Effect.Effect<Decided<A>, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* load;
        const company = yield* companies.get(current.companyId);
        return yield* Effect.flatMap(decide(current, company), (decided) =>
          store.save(current, decided),
        ).pipe(Tenancy.withCompany(current.companyId));
      }),
    );

/** What changes stored requisitions and orders, for services and subscribers alike. */
export const changing = Effect.map(
  Effect.all(
    {
      orders: PurchaseOrderRepository.PurchaseOrderRepository,
      requisitions: PurchaseRequisitionRepository.PurchaseRequisitionRepository,
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ orders, requisitions, recorder, companies, unitOfWork }) => {
    const orderStore = documents(PurchaseOrder.ENTITY, orders, recorder);
    const requisitionStore = documents(PurchaseRequisition.ENTITY, requisitions, recorder);

    /** Links lines of requisitions to what they are on; those of one that is over stay as they are. */
    const link = Effect.fnUntraced(function* (
      links: ReadonlyArray<Document.RequisitionLink>,
      to: Requisitions.Linked,
    ) {
      yield* Effect.forEach(
        Arr.dedupe(Arr.map(links, ({ requisitionId }) => requisitionId)),
        Effect.fnUntraced(function* (id) {
          const current = yield* requisitionStore.load(id);
          if (current.status === "closed" || Audit.isArchived(current)) return;
          yield* requisitionStore.save(current, Requisitions.linked(current, links, to));
        }),
        { concurrency: 1, discard: true },
      );
    });

    return {
      orders,
      requisitions,
      recorder,
      companies,
      unitOfWork,
      orderStore,
      requisitionStore,
      link,
      changeOrder: changer(orderStore, companies, unitOfWork),
      changeRequisition: changer(requisitionStore, companies, unitOfWork),
    };
  },
);

/** The requisitions' lines that some lines of an order are for. */
export const linksOf = (lines: ReadonlyArray<PurchaseOrder.OrderLine>) =>
  Arr.flatMap(lines, ({ requisition }) => Option.toArray(requisition));

/** The lines of an order that have nothing left to come of them. */
export const emptied = ({ lines }: PurchaseOrder.PurchaseOrder) =>
  Arr.filter(lines, ({ quantity }) => BigDecimal.isZero(quantity.amount));

/** What asks for approvals. */
export const makeApproving = Effect.map(Effect.service(Approvals.Approvals), (approvals) => ({
  /** Asks for a document to be approved: the approval it waits for, or `None` when it needs nobody. */
  ask: (
    entityKind: string,
    entityId: string,
    attributes: ApprovalPolicy.Attributes,
    comment?: string,
  ) =>
    Effect.map(
      approvals.request({
        document: { entityKind, entityId },
        attributes,
        ...(comment !== undefined && { comment }),
      }),
      ({ id, status, requestedAt, requestedBy }) =>
        status === "approved"
          ? Option.none<Document.Submission>()
          : Option.some<Document.Submission>({
              requestId: id,
              at: requestedAt,
              by: requestedBy.id,
            }),
    ),
  /** Takes back what waits for approval, if anything does. */
  withdraw: (submission: Option.Option<Pick<Document.Submission, "requestId">>) =>
    Option.match(submission, {
      onNone: () => Effect.void,
      onSome: ({ requestId }) => Effect.asVoid(approvals.withdraw(requestId)),
    }),
}));

/** What a policy's rules may ask of a document, but for its amount and categories. */
export const chargedTo = ({
  department,
  costCentre,
}: Pick<PurchaseOrder.PurchaseOrder, "department" | "costCentre">) => ({
  ...(Option.isSome(department) && { department: department.value }),
  ...(Option.isSome(costCentre) && { costCentre: costCentre.value }),
});

/** How an approval ended. */
export interface Verdict {
  readonly requestId: ApprovalRequest.RequestId;
  readonly outcome: "approved" | "rejected" | "withdrawn";
}

const isFor = (
  waiting: Option.Option<Pick<Document.Submission, "requestId">>,
  { requestId }: Verdict,
) => Option.exists(waiting, (each) => each.requestId === requestId);

/** A requisition once an approval ended, if it waits for that one. */
export const settleRequisition = (
  requisition: PurchaseRequisition.PurchaseRequisition,
  verdict: Verdict,
  stamp: Audit.Stamp,
): Decided<PurchaseRequisition.PurchaseRequisition> => {
  if (!isFor(requisition.submission, verdict)) return { next: requisition, events: [] };
  const submission = Option.none();
  const mark = Option.some({ ...stamp, reason: Option.none() });
  return Match.value(verdict.outcome).pipe(
    Match.when("approved", () =>
      Requisitions.changedRequisition(
        requisition,
        { submission, approved: mark },
        PurchaseRequisitionEvent.Approved,
      ),
    ),
    Match.when("rejected", () =>
      Requisitions.changedRequisition(
        requisition,
        { submission, rejected: mark },
        PurchaseRequisitionEvent.Rejected,
      ),
    ),
    Match.when("withdrawn", () =>
      Requisitions.changedRequisition(
        requisition,
        { submission },
        PurchaseRequisitionEvent.Updated,
      ),
    ),
    Match.exhaustive,
  );
};

/** An order with an amendment that needs no approval, or has it. */
export const applied = (
  order: PurchaseOrder.PurchaseOrder,
  amending: Orders.Amending,
  { rounding }: Company.Company,
  stamp: Audit.Stamp,
) =>
  Result.map(Orders.amendedOrder(order, amending, rounding.mode), (next) =>
    Orders.amended(
      order,
      Orders.settled(next, {
        proposal: Option.none(),
        // What was approved for more still is.
        approved: Option.map(order.approved, (approval) =>
          BigDecimal.isGreaterThan(next.totals.total.amount, approval.total.amount)
            ? { ...stamp, total: next.totals.total }
            : approval,
        ),
      }),
      stamp,
      amending.reason,
    ),
  );

/** An order once an approval ended, if it or an amendment to it waits for that one. */
export const settleOrder = (
  order: PurchaseOrder.PurchaseOrder,
  verdict: Verdict,
  stamp: Audit.Stamp,
  company: Company.Company,
): Decided<PurchaseOrder.PurchaseOrder> => {
  const rejected = Option.some({ ...stamp, reason: Option.none() });
  if (isFor(order.submission, verdict)) {
    const submission = Option.none();
    return Match.value(verdict.outcome).pipe(
      Match.when("approved", () =>
        Orders.named(
          order,
          { submission, approved: Option.some({ ...stamp, total: order.totals.total }) },
          PurchaseOrderEvent.Approved,
        ),
      ),
      Match.when("rejected", () =>
        Orders.named(order, { submission, rejected }, PurchaseOrderEvent.Rejected),
      ),
      Match.when("withdrawn", () =>
        Orders.named(order, { submission }, PurchaseOrderEvent.Updated),
      ),
      Match.exhaustive,
    );
  }
  if (Option.isNone(order.proposal) || !isFor(order.proposal, verdict)) {
    return { next: order, events: [] };
  }
  const dropped = { proposal: Option.none() };
  if (verdict.outcome === "withdrawn") {
    return Orders.named(order, dropped, PurchaseOrderEvent.Updated);
  }
  // Goods that came in the meantime may be more than the amendment leaves.
  const decided =
    verdict.outcome === "approved"
      ? Result.getSuccess(applied(order, order.proposal.value, company, stamp))
      : Option.none();
  return Option.getOrElse(decided, () => Orders.named(order, dropped, PurchaseOrderEvent.Rejected));
};

/** What a new order is drafted from. */
export interface Opening {
  readonly supplierId: Party.PartyId;
  readonly input: Omit<PurchaseOrder.CreateInput, "supplierId" | "lines">;
  readonly wanted: ReadonlyArray<Drafting.Wanted>;
  readonly rfqId?: typeof Document.RequestForQuotationId.Type;
}

/** What makes new orders, and new lines of them. */
export const makeWriting = Effect.map(
  Effect.all(
    {
      changing,
      drafting: Drafting.makeDrafting,
      parties: Parties.Parties,
      numbers: NumberSequence.NumberSequences,
      registry: Extension.ExtensionRegistry,
    },
    { concurrency: 1 },
  ),
  ({ changing: { orderStore, link }, drafting, parties, numbers, registry }) => {
    /** The supplier, and the customer where goods go to one, as they are now. */
    const snapshots = Effect.fnUntraced(function* (
      { id: companyId, country }: Company.Company,
      supplierId: Party.PartyId,
      deliverTo: PurchaseOrder.PurchaseOrder["deliverTo"],
    ) {
      return {
        supplier: yield* parties.snapshot(supplierId, {
          purpose: "billing",
          companyId,
          from: country,
        }),
        shipTo: yield* Effect.transposeOption(
          Option.map(Document.receiverOf(deliverTo), (partyId) =>
            parties.snapshot(partyId, { purpose: "shipping", companyId, from: country }),
          ),
        ),
      };
    });

    return {
      drafting,
      snapshots,
      registry,
      /** Stores a new draft; the caller opens the transaction, and says of which company. */
      open: Effect.fnUntraced(function* (
        company: Company.Company,
        id: PurchaseOrder.PurchaseOrderId,
        { supplierId, input, wanted, rfqId }: Opening,
      ) {
        const supplier = yield* drafting.supplierOf(company, supplierId);
        const deliverTo = yield* Effect.transposeOption(
          Option.map(Option.fromUndefinedOr(input.deliverTo), drafting.destination),
        );
        const header = {
          supplierId: supplier.id,
          currency: input.currency ?? Drafting.currencyOf(company, supplier.profile),
          orderedOn: yield* todayAt(company),
          deliverTo,
        };
        const lines = yield* drafting.linesOf(company, supplier, header, wanted);
        const next = Orders.derived({
          ...header,
          ...(yield* snapshots(company, supplier.id, deliverTo)),
          id,
          companyId: company.id,
          number: yield* numbers.next(company.id, PurchaseOrder.documentType),
          supplierReference: Option.fromUndefinedOr(input.supplierReference),
          expectedOn: Option.fromUndefinedOr(input.expectedOn),
          paymentTerms: Option.fromUndefinedOr(input.paymentTerms),
          department: Option.fromUndefinedOr(input.department),
          costCentre: Option.fromUndefinedOr(input.costCentre),
          note: Option.fromUndefinedOr(input.note),
          rfqId: Option.fromUndefinedOr(rfqId),
          lines,
          submission: Option.none(),
          approved: Option.none(),
          rejected: Option.none(),
          sent: Option.none(),
          cancelled: Option.none(),
          closed: Option.none(),
          proposal: Option.none(),
          amendments: [],
          receipts: [],
          bills: [],
          extensions: yield* registry.validate(PurchaseOrder.ENTITY, input.extensions ?? {}),
          audit: yield* Audit.created,
        });
        const stored = yield* orderStore.insert({
          next,
          events: [happened(PurchaseOrderEvent.Created, PurchaseOrderEvent.payloadOf(next))],
        });
        yield* link(linksOf(lines), { orderId: Option.some(id) });
        return stored;
      }),
    };
  },
);
