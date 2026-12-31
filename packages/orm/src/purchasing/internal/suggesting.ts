/** Writes replenishment suggestions: what the service, the subscribers and the workflow share. */

import * as Drafting from "./drafting.js";
import { PurchasingStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Money from "@thomasfosterau/effect-biz/Money";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
import * as SuggestionEvent from "@thomasfosterau/effect-biz/purchasing/SuggestionEvent";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

type What = Pick<Suggestion.Need, "variantId" | "warehouseId">;

const isSameNeed = (left: What, right: What) =>
  left.variantId === right.variantId && left.warehouseId === right.warehouseId;

/** What makes suggestions. */
export const makeSuggesting = Effect.map(
  Effect.all(
    {
      repository: PurchasingStores.from("suggestions"),
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      drafting: Drafting.makeDrafting,
    },
    { concurrency: 1 },
  ),
  ({ repository, recorder, companies, drafting }) => {
    const store = documents(Suggestion.ENTITY, repository, recorder);

    /** What to order of whom; `None` when nobody sells it at a price, or it is not to be bought. */
    const proposedFor = Effect.fnUntraced(function* (
      company: Company.Company,
      catalogue: Drafting.Catalogue,
      { variantId, quantity, neededBy }: Suggestion.Need,
    ) {
      const today = yield* todayAt(company);
      const offer = yield* drafting
        .bestOffer(company, catalogue, variantId, { quantity, on: today })
        .pipe(Effect.catchTag("BusinessRuleViolation", () => Effect.succeedNone));

      return Option.map(offer, ({ leadTimeDays, total, expectedOn, ...each }) => ({
        supplierId: each.supplierId,
        supplierProductId: each.supplierProductId,
        quantity: each.quantity,
        unitPrice: each.unitPrice,
        total: Money.round(
          total,
          new Rounding.RoundingPolicy({
            mode: company.rounding.mode,
            scale: Currency.minorUnits(total.currency),
          }),
        ),
        orderBy:
          neededBy === undefined
            ? Option.none()
            : Option.map(leadTimeDays, (days) => CalendarDate.addDays(neededBy, -days)),
        expectedOn,
        isLate: neededBy !== undefined && Option.exists(expectedOn, (on) => on > neededBy),
      }));
    });

    return {
      repository,
      store,
      companies,
      drafting,
      /**
       * Records what a run needs, once for each variant and warehouse: anew, or
       * in place of what an earlier run needed that is open still. The caller
       * opens the transaction.
       */
      suggest: Effect.fnUntraced(function* (
        companyId: Tenancy.CompanyId,
        { run, source = "replenishment", needs }: Suggestion.SuggestInput,
      ) {
        const company = yield* companies.get(companyId);
        const wanted = Array.dedupeWith(needs, isSameNeed);
        const variantIds = Array.dedupe(Array.map(wanted, ({ variantId }) => variantId));
        const catalogue = yield* drafting.catalogueOf(variantIds);
        const known = yield* Array.isReadonlyArrayNonEmpty(variantIds)
          ? everyPage((page) =>
              repository.find({ eq: { companyId }, in: { variantId: variantIds } }, page),
            ).pipe(Effect.catchTag("ValidationError", Effect.die))
          : Effect.succeed([]);
        const suggested = yield* Effect.forEach(
          wanted,
          Effect.fnUntraced(function* (need) {
            const same = Array.filter(known, (each) => isSameNeed(each, need));
            if (Array.some(same, (each) => each.run === run)) return Option.none();
            const proposed = yield* proposedFor(company, catalogue, need);
            const said = {
              source,
              run,
              quantity: need.quantity,
              neededBy: Option.fromUndefinedOr(need.neededBy),
              proposed,
              supplierId: Option.map(proposed, ({ supplierId }) => supplierId),
            };
            const open = Array.findFirst(same, ({ status }) => status === "open");
            if (Option.isSome(open)) {
              const next = new Suggestion.Suggestion({ ...fieldsOf(open.value), ...said });
              return Option.some(
                yield* store.save(open.value, {
                  next,
                  events: [happened(SuggestionEvent.Updated, SuggestionEvent.payloadOf(next))],
                }),
              );
            }
            const next = new Suggestion.Suggestion({
              ...said,
              id: yield* drafting.generate(Suggestion.SuggestionId),
              companyId,
              variantId: need.variantId,
              warehouseId: need.warehouseId,
              status: "open",
              settled: Option.none(),
              orderId: Option.none(),
              requisitionId: Option.none(),
              audit: yield* Audit.created,
            });

            return Option.some(
              yield* store.insert({
                next,
                events: [happened(SuggestionEvent.Created, SuggestionEvent.payloadOf(next))],
              }),
            );
          }),
          { concurrency: 1 },
        ).pipe(Tenancy.withCompany(companyId));

        return Array.getSomes(suggested);
      }),
    };
  },
);
