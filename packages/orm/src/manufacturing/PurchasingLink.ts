/**
 * The subscriber between planning and purchasing. It is in a file of its own
 * so that a host without the purchasing module need not load it.
 *
 * {@link requestPurchases} suggests orders for what an applied plan says to
 * buy. Neither module knows of the other.
 *
 * See {@link requestPurchases} for an example.
 *
 * @module
 */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import type * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import { Applying } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { productsAs, unitsAs } from "../catalogue/internal/reading.js";
import { productsOf, unitsIn } from "../catalogue/internal/reads.js";
import { asSystem } from "../internal/asSystem.js";
import type { LookUp } from "../LookUp.js";

/** What this link asks of planning, the catalogue and purchasing. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "manufacturing.request-purchases",
  actions: [
    Planning.actions.action("read"),
    Products.actions.action("list"),
    Units.actions.action("list"),
    PurchaseOrders.actions.action("list"),
    PurchaseRequisitions.actions.action("list"),
    Replenishment.actions.action("list"),
    Replenishment.actions.action("suggest"),
    Replenishment.actions.action("dismiss"),
  ],
};

const asLink = (service: string) => asSystem(lookUp.name, service);

const dependencies = Effect.all(
  {
    planning: Planning.Planning,
    products: productsAs(lookUp),
    units: unitsAs(lookUp),
    orders: PurchaseOrders.PurchaseOrders,
    requisitions: PurchaseRequisitions.PurchaseRequisitions,
    replenishment: Replenishment.Replenishment,
  },
  { concurrency: 1 },
);

/** Some of a variant that somebody is buying. */
interface Bought {
  readonly variantId: Product.VariantId;
  readonly quantity: Quantity.Quantity;
}

const boughtOf = (
  variantId: Option.Option<Product.VariantId>,
  quantity: Quantity.Quantity,
): ReadonlyArray<Bought> =>
  Array.map(Option.toArray(variantId), (id) => ({ variantId: id, quantity }));

const goesTo = (to: Option.Option<Document.Destination>, warehouseId: string) =>
  Option.exists(
    to,
    (each) => Predicate.isTagged(each, "Warehouse") && each.warehouseId === warehouseId,
  );

const requesting = ({
  planning,
  products,
  units,
  orders,
  requisitions,
  replenishment,
}: Effect.Success<typeof dependencies>) => {
  /** What is on orders that the run did not count: those that were not sent when it was made. */
  const onOrders = Effect.fnUntraced(function* ({
    companyId,
    warehouseId,
    audit,
  }: PlanningRun.PlanningRun) {
    const found = yield* everyPage((page) =>
      orders.find(
        { eq: { companyId }, in: { status: ["draft", "submitted", "approved", "sent"] } },
        page,
      ),
    ).pipe(asLink("PurchaseOrders"));
    const unknown = Array.filter(
      found,
      ({ deliverTo, sent }) =>
        goesTo(deliverTo, warehouseId) &&
        Option.match(sent, {
          onNone: () => true,
          onSome: ({ at }) => DateTime.isGreaterThan(at, audit.createdAt),
        }),
    );

    const goods = Array.filter(
      Array.flatMap(unknown, ({ lines }) => lines),
      ({ kind }) => kind === "goods",
    );

    return Array.flatMap(goods, (line) => {
      const { variantId, quantity } = PurchaseOrderEvent.movedOf(line, line.quantity);
      return boughtOf(variantId, quantity);
    });
  });

  /** What is asked for and on no order yet. */
  const onRequisitions = Effect.fnUntraced(function* ({
    companyId,
    warehouseId,
  }: PlanningRun.PlanningRun) {
    const found = yield* everyPage((page) =>
      requisitions.find(
        { eq: { companyId }, in: { status: ["draft", "submitted", "approved"] } },
        page,
      ),
    ).pipe(asLink("PurchaseRequisitions"));

    const placed = Array.flatMap(found, ({ deliverTo, lines }) =>
      Array.map(lines, (line) => ({ line, to: Option.orElse(line.deliverTo, () => deliverTo) })),
    );
    const waiting = Array.filter(
      placed,
      ({ line, to }) => Option.isNone(line.orderId) && goesTo(to, warehouseId),
    );

    return Array.flatMap(waiting, ({ line }) => boughtOf(line.variantId, line.quantity));
  });

  /** How much of each variant is being bought, in its product's own unit. */
  const coveredBy = Effect.fnUntraced(function* (bought: ReadonlyArray<Bought>) {
    const found = yield* productsOf(
      products,
      Array.map(bought, ({ variantId }) => variantId),
    );
    const known = yield* unitsIn(units);

    return Array.reduce(
      bought,
      HashMap.empty<Product.VariantId, BigDecimal.BigDecimal>(),
      (covered, { variantId, quantity }) =>
        Option.match(
          Option.flatMap(HashMap.get(found, variantId), (packaging) =>
            Option.getSuccess(Unit.convert(known, quantity, packaging.baseUnit, { packaging })),
          ),
          {
            // In a unit that the product no longer has: nobody can say how much it is.
            onNone: () => covered,
            onSome: ({ amount }) =>
              HashMap.modifyAt(covered, variantId, (before) =>
                Option.some(
                  Option.match(before, {
                    onNone: () => amount,
                    onSome: (sum) => BigDecimal.sum(sum, amount),
                  }),
                ),
              ),
          },
        ),
    );
  });

  return Effect.fnUntraced(function* (runId: PlanningRun.PlanningRunId) {
    const run = yield* planning.get(runId).pipe(asLink("Planning"));
    const { companyId, warehouseId } = run;
    const open = yield* everyPage((page) =>
      replenishment.find(
        { eq: { companyId, warehouseId, source: "planning", status: "open" } },
        page,
      ),
    ).pipe(asLink("Replenishment"));
    // A later plan was heard of first.
    if (Array.some(open, (each) => each.run > runId)) return;
    const toBuy = yield* everyPage((page) =>
      planning.lines(runId, { eq: { kind: "buy" } }, page),
    ).pipe(asLink("Planning"));
    const covered = yield* coveredBy([...(yield* onOrders(run)), ...(yield* onRequisitions(run))]);
    const needs = Applying.nextPurchases(toBuy, covered);
    const stale = Array.filter(
      open,
      ({ variantId }) => !Array.some(needs, (need) => need.variantId === variantId),
    );
    yield* Effect.forEach(
      Array.chunksOf(stale, Document.maxLines),
      (some) =>
        replenishment.dismiss({
          ids: Array.map(some, ({ id }) => id),
          reason: "No longer needed by the plan",
        }),
      { concurrency: 1, discard: true },
    ).pipe(asLink("Replenishment"));
    yield* replenishment
      .suggest({
        run: runId,
        source: "planning",
        needs: Array.map(needs, (need) => ({ ...need, warehouseId })),
      })
      .pipe(asLink("Replenishment"), Tenancy.withCompany(companyId));
  });
};

/**
 * Suggests what to buy for a plan once it is applied, as suggestions of
 * purchasing whose source is `planning`: of each variant, what has to be
 * ordered next. What somebody is already buying and the plan did not count is
 * taken off: what is on orders that were not sent yet, and on requisitions.
 * What an earlier plan suggested and this one does not need is dismissed.
 *
 * Give a host this or inventory's `requestPurchases`, or both where some
 * warehouses are not planned: planning keeps to the replenishment rules too,
 * and of each variant and warehouse one suggestion is open, which is whatever
 * was said last.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/manufacturing/PurchasingLink";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([PurchasingLink.requestPurchases]);
 * ```
 */
export const requestPurchases: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | Planning.Planning
    | Products.Products
    | PurchaseOrders.PurchaseOrders
    | PurchaseRequisitions.PurchaseRequisitions
    | Replenishment.Replenishment
    | Units.Units
  >
> = Subscriber.make(
  "manufacturing.request-purchases",
  [PlanningRunEvent.Applied],
  ({ payload: { planningRunId } }) =>
    Effect.flatMap(dependencies, (services) => requesting(services)(planningRunId)),
);
