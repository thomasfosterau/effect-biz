/** What the commands on a routing and on a work centre decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import type * as Company from "../../Company.js";
import type * as Product from "../../catalogue/Product.js";
import type * as Unit from "../../catalogue/Unit.js";
import { fieldsOf } from "../../internal/copying.js";
import * as Money from "../../Money.js";
import * as Routing from "../Routing.js";
import * as RoutingEvent from "../RoutingEvent.js";
import type * as WorkCentre from "../WorkCentre.js";
import { decisions } from "./revisions.js";
import * as Rules from "./rules.js";
import { violation } from "./violation.js";

/** Every work centre that a routing uses, each once. */
export const centresOf = ({
  operations,
}: Pick<Routing.Routing, "operations">): ReadonlyArray<WorkCentre.WorkCentreId> =>
  Array.dedupe(Array.map(operations, ({ workCentreId }) => workCentreId));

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
