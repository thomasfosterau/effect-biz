/** Writes new requisitions: what the service, the subscribers and replenishment share. */

import * as Drafting from "./drafting.js";
import { PurchasingStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { documents, happened, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import { Requisitions, fine } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseRequisitionEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionEvent";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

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
      repository: PurchasingStores.from("requisitions"),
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
        dimensions: input.dimensions ?? DimensionSet.empty,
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
        Array.flatMap(inputs, ({ variantId }) => (variantId === undefined ? [] : [variantId])),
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
