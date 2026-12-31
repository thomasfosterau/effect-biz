/** Looks at what warehouses have by their rules, for the service, the subscriber and purchasing. */

import { availabilityReader } from "./availability.js";
import { rowsOf } from "./books.js";
import { InventoryStores } from "./stores.js";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
import * as ReplenishmentRule from "@thomasfosterau/effect-biz/inventory/ReplenishmentRule";
import {
  documents,
  fieldsOf,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** Which of a company's rules to look at. */
export interface RulesOf {
  readonly companyId: Tenancy.CompanyId;
  readonly warehouseIds?: ReadonlyArray<Location.WarehouseId>;
  readonly variantIds?: ReadonlyArray<Product.VariantId>;
  readonly route?: ReplenishmentRule.Route;
}

/** How many rules one unit of work looks at. */
const atOnce = 50;

/** What looks at stock by the rules. */
export const replenishing = Effect.map(
  Effect.all(
    {
      rules: InventoryStores.from("rules"),
      companies: Effect.service(Company.CompanyRepository),
      recorder: Effect.service(EventRecorder.EventRecorder),
      ids: Effect.service(Id.IdGenerator),
      unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
      availabilityOf: availabilityReader,
    },
    { concurrency: 1 },
  ),
  ({ rules, companies, recorder, ids, unitOfWork, availabilityOf }) => {
    const store = documents(ReplenishmentRule.ENTITY, rules, recorder);

    const rulesOf = ({ companyId, warehouseIds, variantIds, route }: RulesOf) =>
      rowsOf((page) =>
        rules.find(
          {
            eq: { companyId, ...(route !== undefined && { route }) },
            in: {
              ...(warehouseIds !== undefined && { warehouseId: warehouseIds }),
              ...(variantIds !== undefined && { variantId: variantIds }),
            },
          },
          page,
        ),
      );

    /** What some rules find too little of on a day. */
    const shortagesOf = Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      those: ReadonlyArray<ReplenishmentRule.ReplenishmentRule>,
      today: CalendarDate.CalendarDate,
    ) {
      const there = yield* availabilityOf({
        companyId,
        variantIds: Array.dedupe(Array.map(those, ({ variantId }) => variantId)),
        warehouseIds: Array.dedupe(Array.map(those, ({ warehouseId }) => warehouseId)),
      });

      return Array.map(those, (rule) => {
        const projected = Option.match(
          Array.findFirst(
            there,
            (each) => each.variantId === rule.variantId && each.warehouseId === rule.warehouseId,
          ),
          { onNone: () => Decimal.zero, onSome: (each) => each.projected },
        );
        return { rule, short: ReplenishmentRule.shortageOf(rule, projected, today) };
      });
    });

    /** Opens the signal of a rule that finds too little, or closes that of one that does not. */
    const settle = Effect.fnUntraced(function* ({
      rule,
      short,
    }: Array.ReadonlyArray.Infer<Effect.Success<ReturnType<typeof shortagesOf>>>) {
      if (Option.isSome(short) && Option.isNone(rule.signal)) {
        const signal = {
          id: yield* Effect.provideService(
            Id.generate(ReplenishmentRule.SignalId),
            Id.IdGenerator,
            ids,
          ),
          quantity: short.value,
          at: yield* DateTime.now,
        };
        const next = new ReplenishmentRule.ReplenishmentRule({
          ...fieldsOf(rule),
          signal: Option.some(signal),
        });
        return yield* store.save(rule, {
          next,
          events: [
            happened(ReplenishmentEvent.Needed, {
              ...ReplenishmentEvent.payloadOf(next),
              signalId: signal.id,
              quantity: new Quantity.Quantity({ amount: signal.quantity, unit: rule.unit }),
            }),
          ],
        });
      }
      if (Option.isNone(short) && Option.isSome(rule.signal)) {
        const next = new ReplenishmentRule.ReplenishmentRule({
          ...fieldsOf(rule),
          signal: Option.none(),
        });
        return yield* store.save(rule, {
          next,
          events: [
            happened(ReplenishmentEvent.Satisfied, {
              ...ReplenishmentEvent.payloadOf(next),
              signalId: rule.signal.value.id,
            }),
          ],
        });
      }

      return rule;
    });

    return {
      companies,
      /** Looks at the rules, and gives those whose signal is open after. */
      evaluate: Effect.fnUntraced(function* (which: RulesOf) {
        const { companyId } = which;
        const today = yield* todayAt(yield* companies.get(companyId));
        const found = yield* Effect.forEach(
          Array.chunksOf(
            Array.map(yield* rulesOf(which), ({ id }) => id),
            atOnce,
          ),
          (some) =>
            UnitOfWork.within(
              unitOfWork,
              Effect.gen(function* () {
                const those = yield* rules.getMany(some);
                return yield* Effect.forEach(yield* shortagesOf(companyId, those, today), settle, {
                  concurrency: 1,
                });
              }),
            ),
          { concurrency: 1 },
        );

        return Array.filter(Array.flatten(found), ({ signal }) => Option.isSome(signal));
      }),
      /** What the rules find too little of now, whatever was signalled. */
      needsOf: Effect.fnUntraced(function* (which: RulesOf) {
        const { companyId } = which;
        const today = yield* todayAt(yield* companies.get(companyId));
        const those = yield* rulesOf(which);

        return Array.flatMap(yield* shortagesOf(companyId, those, today), ({ rule, short }) =>
          Option.toArray(Option.map(short, (quantity) => ({ rule, quantity }))),
        );
      }),
    };
  },
);
