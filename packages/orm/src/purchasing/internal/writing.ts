/** Writes requisitions and orders together: what the module's services and subscribers share. */

import * as Drafting from "./drafting.js";
import { PurchasingStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import {
  changer,
  documents,
  expecting,
  happened,
  refuseIf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import {
  Orders,
  Requisitions,
  Returns,
} from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** What changes stored requisitions and orders, for services and subscribers alike. */
export const changing = Effect.map(
  Effect.all(
    {
      orders: PurchasingStores.from("orders"),
      requisitions: PurchasingStores.from("requisitions"),
      returns: PurchasingStores.from("returns"),
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ orders, requisitions, returns, recorder, companies, unitOfWork }) => {
    const orderStore = documents(PurchaseOrder.ENTITY, orders, recorder);
    const requisitionStore = documents(PurchaseRequisition.ENTITY, requisitions, recorder);

    const returnStore = documents(PurchaseReturn.ENTITY, returns, recorder);
    const changeOrder = changer(orderStore, companies, unitOfWork);

    /** Links lines of requisitions to what they are on; those of one that is over stay as they are. */
    const link = Effect.fnUntraced(function* (
      links: ReadonlyArray<Document.RequisitionLink>,
      to: Requisitions.Linked,
    ) {
      yield* Effect.forEach(
        Array.dedupe(Array.map(links, ({ requisitionId }) => requisitionId)),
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
      returnStore,
      changeOrder,
      /** Records a bill or credit note on its order, and on the return that it is for. */
      recordBill: (
        load: ReturnType<typeof orderStore.load>,
        allowed: ReadonlyArray<PurchaseOrder.Status>,
        { returnId, kind = "bill", ...bill }: PurchaseOrder.BillInput,
      ) =>
        changeOrder(load, (order) =>
          Effect.gen(function* () {
            yield* expecting(PurchaseOrder.ENTITY, order, allowed, "bill");
            const recorded = { ...bill, kind, at: yield* DateTime.now };
            const decided = yield* Effect.fromResult(Orders.billed(order, recorded));
            // One that was recorded before is on the return already.
            if (returnId !== undefined && Array.isReadonlyArrayNonEmpty(decided.events)) {
              const sent = yield* returnStore.load(returnId);
              yield* refuseIf(
                sent.orderId !== order.id,
                () => new BizError.NotFound({ entity: PurchaseReturn.ENTITY, id: returnId }),
              );
              yield* expecting(PurchaseReturn.ENTITY, sent, ["sent", "credited"], "credit");
              yield* returnStore.save(sent, Returns.creditSettled(sent, decided.next, recorded));
            }

            return decided;
          }),
        ),
      changeRequisition: changer(requisitionStore, companies, unitOfWork),
    };
  },
);

/** The requisitions' lines that some lines of an order are for. */
export const linksOf = (lines: ReadonlyArray<PurchaseOrder.OrderLine>) =>
  Array.flatMap(lines, ({ requisition }) => Option.toArray(requisition));

/** The lines of an order that have nothing left to come of them. */
export const emptied = ({ lines }: PurchaseOrder.PurchaseOrder) =>
  Array.filter(lines, ({ quantity }) => BigDecimal.isZero(quantity.amount));

/** What a policy's rules may ask of a document, but for its amount and categories. */
export const chargedTo = ({
  department,
  costCentre,
}: Pick<PurchaseOrder.PurchaseOrder, "department" | "costCentre">) => ({
  ...(Option.isSome(department) && { department: department.value }),
  ...(Option.isSome(costCentre) && { costCentre: costCentre.value }),
});

/** What a new order is drafted from. */
export interface Opening {
  readonly supplierId: Party.PartyId;
  readonly input: Omit<PurchaseOrder.CreateInput, "supplierId" | "lines">;
  readonly wanted: ReadonlyArray<Orders.Wanted>;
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
          paymentTerms: Option.orElse(Option.fromUndefinedOr(input.paymentTerms), () =>
            Option.flatMap(supplier.profile, ({ paymentTerms }) => paymentTerms),
          ),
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
          returns: Option.none(),
          bills: [],
          payments: Option.none(),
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
