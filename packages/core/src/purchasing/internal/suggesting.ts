/** Writes replenishment suggestions: what the service, the subscribers and the workflow share. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "../../Audit.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Currency from "../../Currency.js";
import * as Company from "../../Company.js";
import * as EventRecorder from "../../EventRecorder.js";
import * as Money from "../../Money.js";
import * as Rounding from "../../Rounding.js";
import * as Tenancy from "../../Tenancy.js";
import * as Suggestion from "../Suggestion.js";
import * as SuggestionEvent from "../SuggestionEvent.js";
import * as SuggestionRepository from "../SuggestionRepository.js";
import { fieldsOf } from "../../internal/copying.js";
import * as Drafting from "./drafting.js";
import { documents, everyPage, happened, todayAt } from "../../internal/service.js";

type What = Pick<Suggestion.Need, "variantId" | "warehouseId">;

const isSameNeed = (left: What, right: What) =>
  left.variantId === right.variantId && left.warehouseId === right.warehouseId;

/** What makes suggestions. */
export const makeSuggesting = Effect.map(
  Effect.all(
    {
      repository: SuggestionRepository.SuggestionRepository,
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
        const wanted = Arr.dedupeWith(needs, isSameNeed);
        const variantIds = Arr.dedupe(Arr.map(wanted, ({ variantId }) => variantId));
        const catalogue = yield* drafting.catalogueOf(variantIds);
        const known = yield* Arr.isReadonlyArrayNonEmpty(variantIds)
          ? everyPage((page) =>
              repository.find({ eq: { companyId }, in: { variantId: variantIds } }, page),
            ).pipe(Effect.catchTag("ValidationError", Effect.die))
          : Effect.succeed([]);
        const suggested = yield* Effect.forEach(
          wanted,
          Effect.fnUntraced(function* (need) {
            const same = Arr.filter(known, (each) => isSameNeed(each, need));
            if (Arr.some(same, (each) => each.run === run)) return Option.none();
            const proposed = yield* proposedFor(company, catalogue, need);
            const said = {
              source,
              run,
              quantity: need.quantity,
              neededBy: Option.fromUndefinedOr(need.neededBy),
              proposed,
              supplierId: Option.map(proposed, ({ supplierId }) => supplierId),
            };
            const open = Arr.findFirst(same, ({ status }) => status === "open");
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
        return Arr.getSomes(suggested);
      }),
    };
  },
);
