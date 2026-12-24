/** Writes new requisitions: what the service, the subscribers and replenishment share. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import type * as Company from "../../Company.js";
import type * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import type * as DomainEvent from "../../DomainEvent.js";
import * as EventRecorder from "../../EventRecorder.js";
import * as Extension from "../../Extension.js";
import * as Money from "../../Money.js";
import * as NumberSequence from "../../NumberSequence.js";
import type * as Party from "../../party/Party.js";
import type * as Document from "../Document.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseRequisitionEvent from "../PurchaseRequisitionEvent.js";
import * as PurchaseRequisitionRepository from "../PurchaseRequisitionRepository.js";
import { fine } from "./amounts.js";
import * as Drafting from "./drafting.js";
import * as Requisitions from "./requisitions.js";
import { documents, happened, todayAt } from "../../internal/service.js";

/** Refuses an estimate in another currency than the requisition's. */
export const checkCurrency = (
  currency: Currency.CurrencyCode,
  price: Option.Option<Money.Money>,
): Effect.Effect<void, BizError.ValidationError> =>
  Option.isNone(price) || price.value.currency === currency
    ? Effect.void
    : BizError.invalid(["estimatedPrice", "currency"], `The requisition is in ${currency}`);

/** What makes new requisitions, and new lines of them. */
export const makeAsking = Effect.map(
  Effect.all(
    {
      repository: PurchaseRequisitionRepository.PurchaseRequisitionRepository,
      recorder: EventRecorder.EventRecorder,
      drafting: Drafting.makeDrafting,
      numbers: NumberSequence.NumberSequences,
      registry: Extension.ExtensionRegistry,
    },
    { concurrency: 1 },
  ),
  ({ repository, recorder, drafting, numbers, registry }) => {
    const store = documents(PurchaseRequisition.ENTITY, repository, recorder);

    const survivorIn = (id: Option.Option<Party.PartyId>) =>
      Effect.transposeOption(Option.map(id, drafting.survivor));

    const destinationIn = (to: Option.Option<Document.Destination>) =>
      Effect.transposeOption(Option.map(to, drafting.destination));

    const lineOf = Effect.fnUntraced(function* (
      company: Company.Company,
      currency: Currency.CurrencyCode,
      catalogue: Drafting.Catalogue,
      input: PurchaseRequisition.LineInput,
    ) {
      const { variantId, quantity, estimatedPrice } = input;
      yield* checkCurrency(currency, Option.fromUndefinedOr(estimatedPrice));
      const supplierId = yield* survivorIn(Option.fromUndefinedOr(input.supplierId));
      const product =
        variantId === undefined
          ? Option.none()
          : Option.some(yield* Effect.fromResult(drafting.purchasable(catalogue, variantId)));
      const offer =
        variantId === undefined || (estimatedPrice !== undefined && Option.isSome(supplierId))
          ? Option.none()
          : yield* drafting.bestOffer(company, catalogue, variantId, {
              quantity,
              currency,
              on: yield* todayAt(company),
              ...(Option.isSome(supplierId) && { supplierId: supplierId.value }),
            });
      return {
        id: yield* drafting.generate(PurchaseRequisition.LineId),
        variantId: Option.fromUndefinedOr(variantId),
        productId: Option.map(product, ({ id }) => id),
        categoryId: Option.flatMap(product, ({ categoryId }) => categoryId),
        description: Option.match(product, {
          onNone: () => input.description ?? "",
          onSome: ({ name }) => name,
        }),
        quantity,
        // What all that has to be bought costs, over what is wanted.
        estimatedPrice: Option.orElse(Option.fromUndefinedOr(estimatedPrice), () =>
          Option.flatMap(offer, ({ total }) =>
            Option.map(Decimal.divide(total.amount, quantity.amount, fine(6)), (each) =>
              Money.make(each, currency),
            ),
          ),
        ),
        supplierId: Option.orElse(supplierId, () => Option.map(offer, (each) => each.supplierId)),
        deliverTo: yield* destinationIn(Option.fromUndefinedOr(input.deliverTo)),
        note: Option.fromUndefinedOr(input.note),
        sales: Option.fromUndefinedOr(input.sales),
        rfqId: Option.none(),
        orderId: Option.none(),
      } satisfies PurchaseRequisition.RequisitionLine;
    });

    /** New lines of a requisition. */
    const linesOf = Effect.fnUntraced(function* (
      company: Company.Company,
      currency: Currency.CurrencyCode,
      inputs: ReadonlyArray<PurchaseRequisition.LineInput>,
    ) {
      const catalogue = yield* drafting.catalogueOf(
        Arr.flatMap(inputs, ({ variantId }) => (variantId === undefined ? [] : [variantId])),
      );
      return yield* Effect.forEach(inputs, (input) => lineOf(company, currency, catalogue, input), {
        concurrency: 1,
      });
    });

    return {
      drafting,
      registry,
      survivorIn,
      destinationIn,
      linesOf,
      /** Stores a new draft; the caller opens the transaction, and says of which company. */
      open: Effect.fnUntraced(function* (
        company: Company.Company,
        id: PurchaseRequisition.PurchaseRequisitionId,
        requester: DomainEvent.ActorRef,
        input: PurchaseRequisition.CreateInput,
      ) {
        const currency = input.currency ?? company.baseCurrency;
        const lines = yield* linesOf(company, currency, input.lines ?? []);
        const next = new PurchaseRequisition.PurchaseRequisition({
          id,
          companyId: company.id,
          number: yield* numbers.next(company.id, PurchaseRequisition.documentType),
          source: input.source ?? "manual",
          requester,
          requestedForId: yield* survivorIn(Option.fromUndefinedOr(input.requestedForId)),
          department: Option.fromUndefinedOr(input.department),
          costCentre: Option.fromUndefinedOr(input.costCentre),
          neededBy: Option.fromUndefinedOr(input.neededBy),
          deliverTo: yield* destinationIn(Option.fromUndefinedOr(input.deliverTo)),
          justification: Option.fromUndefinedOr(input.justification),
          currency,
          lines,
          total: Requisitions.estimateOf({ currency, lines }, company.rounding.mode),
          status: "draft",
          submission: Option.none(),
          approved: Option.none(),
          rejected: Option.none(),
          closed: Option.none(),
          extensions: yield* registry.validate(PurchaseRequisition.ENTITY, input.extensions ?? {}),
          audit: yield* Audit.created,
        });
        return yield* store.insert({
          next,
          events: [
            happened(PurchaseRequisitionEvent.Created, PurchaseRequisitionEvent.payloadOf(next)),
          ],
        });
      }),
    };
  },
);
