/** What the commands on a routing and on a work centre decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import type * as Company from "../../Company.js";
import type * as Product from "../../catalogue/Product.js";
import type * as Unit from "../../catalogue/Unit.js";
import { fieldsOf } from "../../internal/copying.js";
import * as Money from "../../Money.js";
import type * as Quantity from "../../Quantity.js";
import * as Routing from "../Routing.js";
import * as RoutingEvent from "../RoutingEvent.js";
import * as WorkCentre from "../WorkCentre.js";
import * as Recipes from "./recipes.js";
import { decisions } from "./revisions.js";
import * as Rules from "./rules.js";
import { violation } from "./violation.js";

/** Every work centre that a routing uses, each once. */
export const centresOf = ({
  operations,
}: Pick<Routing.Routing, "operations">): ReadonlyArray<WorkCentre.WorkCentreId> =>
  Array.dedupe(Array.map(operations, ({ workCentreId }) => workCentreId));

/** The work centres that routings use. */
export type Centres = HashMap.HashMap<WorkCentre.WorkCentreId, WorkCentre.WorkCentre>;

/** Work centres, each by its id. */
export const centresById = (centres: ReadonlyArray<WorkCentre.WorkCentre>): Centres =>
  HashMap.fromIterable(Array.map(centres, (centre) => [centre.id, centre] as const));

/** What is refused when a variant has no routing. */
export const unrouted = (variantId: Product.VariantId): BizError.BusinessRuleViolation =>
  violation("no-routing", "Nothing says what work it takes on that day", { variantId });

/** A work centre that an operation is done at. */
export const centreIn = (
  centres: Centres,
  id: WorkCentre.WorkCentreId,
): Result.Result<WorkCentre.WorkCentre, BizError.NotFound> =>
  Result.fromOption(
    HashMap.get(centres, id),
    () => new BizError.NotFound({ entity: WorkCentre.ENTITY, id }),
  );

/** How many times its own quantity a routing is gone through to make this much, exactly. */
export const timesMade = (
  catalogue: Pick<Recipes.Recipes, "products" | "units">,
  { variantId, quantity }: Routing.Routing,
  made: Quantity.Quantity,
): Result.Result<Unit.Ratio, Recipes.Refusal> =>
  Result.gen(function* () {
    const wanted = yield* Recipes.inOwnUnit(catalogue, variantId, made);
    const batch = yield* Recipes.inOwnUnit(catalogue, variantId, quantity);

    return {
      numerator: BigDecimal.multiply(wanted.numerator, batch.denominator),
      denominator: BigDecimal.multiply(wanted.denominator, batch.numerator),
    };
  });

const hundred = BigDecimal.fromBigInt(100n);

/** How long work takes at a work centre, by how fast it goes there. */
export const atCentre = (
  { numerator, denominator }: Unit.Ratio,
  { efficiency }: Pick<WorkCentre.WorkCentre, "efficiency">,
): Unit.Ratio => ({
  numerator: BigDecimal.multiply(numerator, hundred),
  denominator: BigDecimal.multiply(denominator, efficiency.value),
});

/** Whether the business makes what a routing is for, and its work can be done where it says. */
export const checkRouting = (
  routing: Routing.Routing,
  products: Rules.Products,
  units: Unit.Units,
  centres: ReadonlyArray<WorkCentre.WorkCentre>,
): Result.Result<Product.Product, BizError.NotFound | BizError.BusinessRuleViolation> =>
  Result.flatMap(Rules.checkMade(products, units, routing), (product) =>
    Option.match(
      Array.findFirst(
        centresOf(routing),
        (id) =>
          !Array.some(
            centres,
            (centre) =>
              centre.id === id &&
              centre.companyId === routing.companyId &&
              !Audit.isArchived(centre),
          ),
      ),
      {
        onNone: () => Result.succeed(product),
        onSome: (workCentreId) =>
          Result.fail(
            violation("work-centre", "It is no active work centre of the company", {
              workCentreId,
            }),
          ),
      },
    ),
  );

/** What the commands on a routing decide. */
export const routingDecisions = /* @__PURE__ */ decisions<Routing.Routing, RoutingEvent.Payload>({
  make: (routing, changes) => new Routing.Routing({ ...fieldsOf(routing), ...changes }),
  events: RoutingEvent,
  payloadOf: RoutingEvent.payloadOf,
  checkComplete: ({ operations }) =>
    Array.isReadonlyArrayNonEmpty(operations)
      ? Result.void
      : Result.fail(violation("no-operations", "Nothing says what is done to make it")),
});

/** What an hour costs, with the rates that were given in place of those there are; nothing where there are none. */
export const ratesWith = (
  { baseCurrency }: Pick<Company.Company, "baseCurrency">,
  given: WorkCentre.RatesInput,
  current: WorkCentre.RatesInput = {},
): Result.Result<WorkCentre.Rates, BizError.BusinessRuleViolation> => {
  const none = Money.zero(baseCurrency);
  const rates = { labour: none, machine: none, overhead: none, ...current, ...given };
  return Array.every(
    [rates.labour, rates.machine, rates.overhead],
    ({ currency }) => currency === baseCurrency,
  )
    ? Result.succeed(rates)
    : Result.fail(
        violation("currency", "A work centre costs the currency that the company's books are in", {
          currency: baseCurrency,
        }),
      );
};
