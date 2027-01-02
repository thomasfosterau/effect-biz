/** What it costs to make something, from the bottom up. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import type * as Unit from "../../catalogue/Unit.js";
import type * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import type * as BillOfMaterials from "../BillOfMaterials.js";
import type * as Explosion from "../Explosion.js";
import * as RolledUpCost from "../RolledUpCost.js";
import type * as Routing from "../Routing.js";
import type * as WorkCentre from "../WorkCentre.js";
import * as Recipes from "./recipes.js";
import * as Routings from "./routing.js";
import * as Rules from "./rules.js";

const policy = /* @__PURE__ */ new Rounding.RoundingPolicy({
  mode: "half-even",
  scale: RolledUpCost.scale,
});

const hundred = BigDecimal.fromBigInt(100n);
const sixty = BigDecimal.fromBigInt(60n);

/** An amount at a rate for so many, rounded. No bill makes nothing, and no unit is worth nothing. */
const over = ({ numerator, denominator }: Unit.Ratio): BigDecimal.BigDecimal =>
  Option.getOrElse(Decimal.divide(numerator, denominator, policy), () => Decimal.zero);

/** What was worked out so far, for one of each variant's own unit. */
interface Known {
  readonly costs: HashMap.HashMap<Product.VariantId, BigDecimal.BigDecimal>;
  /** What is not made, and has no cost. */
  readonly missing: ReadonlyArray<Product.VariantId>;
}

/** What the bills and the costs are of. */
interface Given {
  readonly recipes: Recipes.Recipes;
  /** What one of the own unit costs, of what is not made. */
  readonly bought: HashMap.HashMap<Product.VariantId, Money.Money>;
  /** The routings that count, each by what it makes. */
  readonly routings: HashMap.HashMap<Product.VariantId, Routing.Routing>;
  /** Every work centre that they use. */
  readonly centres: Routings.Centres;
  readonly currency: Currency.CurrencyCode;
  readonly choices: Explosion.Choices;
  readonly on: CalendarDate.CalendarDate;
}

const costIn = ({ costs }: Known, variantId: Product.VariantId) =>
  Option.getOrElse(HashMap.get(costs, variantId), () => Decimal.zero);

/** What an operation costs when this many times its routing's quantity is made, with that share of its setup. */
const operationCost = (
  { code, setupMinutes, runMinutes }: Routing.Operation,
  centre: WorkCentre.WorkCentre,
  times: Unit.Ratio,
  currency: Currency.CurrencyCode,
): RolledUpCost.OperationCost => {
  const { numerator, denominator } = Routings.atCentre(
    {
      numerator: BigDecimal.multiply(BigDecimal.sum(setupMinutes, runMinutes), times.numerator),
      denominator: times.denominator,
    },
    centre,
  );
  const at = (rate: Money.Money) =>
    Money.make(
      over({
        numerator: BigDecimal.multiply(numerator, rate.amount),
        denominator: BigDecimal.multiply(denominator, sixty),
      }),
      currency,
    );
  const { labour, machine, overhead } = centre.rates;
  return {
    operation: code,
    workCentreId: centre.id,
    minutes: over({ numerator, denominator }),
    labour: at(labour),
    machine: at(machine),
    overhead: at(overhead),
  };
};

/** What the work of this much of a variant costs: nothing without a routing. */
const workOf = (
  { recipes, routings, centres, currency }: Given,
  { variantId, quantity }: BillOfMaterials.BillOfMaterials,
): Result.Result<Pick<RolledUpCost.RolledUpCost, "routingId" | "operations">, Recipes.Refusal> =>
  Option.match(HashMap.get(routings, variantId), {
    onNone: () => Result.succeed({ routingId: Option.none(), operations: [] }),
    onSome: (routing) =>
      Result.gen(function* () {
        const times = yield* Routings.timesMade(recipes, routing, quantity);
        const operations = yield* Result.all(
          Array.map(routing.operations, (operation) =>
            Result.map(Routings.centreIn(centres, operation.workCentreId), (centre) =>
              operationCost(operation, centre, times, currency),
            ),
          ),
        );

        return { routingId: Option.some(routing.id), operations };
      }),
  });

/** What a bill's whole quantity costs, when what it uses is known. */
const costOf = (
  given: Given,
  known: Known,
  bill: BillOfMaterials.BillOfMaterials,
): Result.Result<RolledUpCost.RolledUpCost, Recipes.Refusal> =>
  Result.gen(function* () {
    const { recipes, currency, choices, on } = given;
    const components = yield* Result.all(
      Array.map(Recipes.pickedOf(bill, choices), ({ variantId, quantity, component }) =>
        Result.map(Recipes.inOwnUnit(recipes, variantId, quantity), ({ product, ...net }) => {
          const { numerator, denominator } = Recipes.withScrap(net, component);
          const unitCost = costIn(known, variantId);
          const made = HashMap.get(recipes.bills, variantId);
          return {
            componentId: component.id,
            variantId,
            productId: product.id,
            billOfMaterialsId: Option.map(made, ({ id }) => id),
            quantity: new Quantity.Quantity({
              amount: over({ numerator, denominator }),
              unit: product.baseUnit,
            }),
            unitCost: Money.make(unitCost, currency),
            cost: Money.make(
              over({ numerator: BigDecimal.multiply(numerator, unitCost), denominator }),
              currency,
            ),
          };
        }),
      ),
    );
    const { routingId, operations } = yield* workOf(given, bill);
    const all = BigDecimal.sumAll([
      ...Array.map(components, ({ cost }) => cost.amount),
      ...Array.flatMap(operations, ({ labour, machine, overhead }) => [
        labour.amount,
        machine.amount,
        overhead.amount,
      ]),
    ]);
    const byProducts = Array.map(bill.byProducts, ({ variantId, costShare }) => ({
      variantId,
      cost: Money.make(
        over({ numerator: BigDecimal.multiply(all, costShare.value), denominator: hundred }),
        currency,
      ),
    }));
    const left = BigDecimal.subtract(
      all,
      BigDecimal.sumAll(Array.map(byProducts, ({ cost }) => cost.amount)),
    );
    const batch = yield* Recipes.inOwnUnit(recipes, bill.variantId, bill.quantity);

    return {
      variantId: bill.variantId,
      billOfMaterialsId: bill.id,
      routingId,
      on,
      components,
      operations,
      byProducts,
      cost: Money.make(left, currency),
      unitCost: Money.make(
        over({
          numerator: BigDecimal.multiply(left, batch.denominator),
          denominator: batch.numerator,
        }),
        currency,
      ),
    };
  });

/** What everything that a bill uses costs, added to what is known. */
const beneath = (
  given: Given,
  known: Known,
  bill: BillOfMaterials.BillOfMaterials,
  above: ReadonlyArray<Product.VariantId>,
): Result.Result<Known, Recipes.Refusal> => {
  const inside = Array.append(above, bill.variantId);
  const start: Result.Result<Known, Recipes.Refusal> = Result.succeed(known);
  return Array.reduce(Recipes.pickedOf(bill, given.choices), start, (before, { variantId }) =>
    Result.flatMap(before, (so) => learn(given, so, variantId, inside)),
  );
};

/** What one of a variant costs, added to what is known. */
const learn = (
  given: Given,
  known: Known,
  variantId: Product.VariantId,
  above: ReadonlyArray<Product.VariantId>,
): Result.Result<Known, Recipes.Refusal> => {
  if (HashMap.has(known.costs, variantId)) return Result.succeed(known);
  if (Array.contains(above, variantId)) return Result.fail(Rules.cycle(variantId));
  const withCost = (so: Known, cost: BigDecimal.BigDecimal): Known => ({
    ...so,
    costs: HashMap.set(so.costs, variantId, cost),
  });
  return Option.match(HashMap.get(given.recipes.bills, variantId), {
    onNone: () =>
      Result.succeed(
        Option.match(HashMap.get(given.bought, variantId), {
          onNone: () => ({
            ...withCost(known, Decimal.zero),
            missing: Array.append(known.missing, variantId),
          }),
          onSome: ({ amount }) => withCost(known, amount),
        }),
      ),
    onSome: (bill) =>
      Result.flatMap(beneath(given, known, bill, above), (so) =>
        Result.map(costOf(given, so, bill), ({ unitCost }) => withCost(so, unitCost.amount)),
      ),
  });
};

/** What it costs to make what one of the bills makes. */
export const rollUp = (
  given: Given,
  bill: BillOfMaterials.BillOfMaterials,
): Result.Result<RolledUpCost.RolledUpCost, Recipes.Refusal> =>
  Result.gen(function* () {
    yield* Recipes.checkChoices(given.recipes, given.choices);
    const known = yield* beneath(given, { costs: HashMap.empty(), missing: [] }, bill, []);
    if (Array.isReadonlyArrayNonEmpty(known.missing)) {
      return yield* Result.fail(
        Rules.violation("no-cost", "Nothing says what some of it costs", {
          variantIds: Array.join(known.missing, ", "),
        }),
      );
    }

    return yield* costOf(given, known, bill);
  });
