/** What `WorkOrders` does, over its store, with what it asks of the bills, the routings and inventory. */

import { productsOf, unitsIn } from "../../catalogue/internal/reads.js";
import { CatalogueStores } from "../../catalogue/internal/stores.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type * as LeadTime from "@thomasfosterau/effect-biz/manufacturing/LeadTime";
import { Doing, Ordering, Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import {
  changer,
  documents,
  everyPage,
  expecting,
  fieldsOf,
  refuseIf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { billsOfMaterials } from "./billsOfMaterials.js";
import { routings } from "./routings.js";
import { workOrderStore } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: workOrderStore,
    bills: billsOfMaterials,
    routes: routings,
    products: CatalogueStores.from("products"),
    units: CatalogueStores.from("units"),
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
    registry: Extension.ExtensionRegistry,
    numbers: NumberSequence.NumberSequences,
    unitOfWork: UnitOfWork.UnitOfWork,
    ids: Id.IdGenerator,
    warehouses: Warehouses.Warehouses,
    reservations: Reservations.Reservations,
    arrivals: Arrivals.Arrivals,
    stock: Stock.Stock,
  },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

/** Asks inventory as the system principal: whoever runs orders may have nothing to do with the stock. */
const asSystem =
  (service: string) =>
  <A, E extends BizError.BizError, R>(self: Effect.Effect<A, E | BizError.Forbidden, R>) =>
    self.pipe(
      Effect.catchTag("Forbidden", () => Effect.fail(new BizError.Unavailable({ service }))),
      Authorization.withActor(),
      Auth.System.provide(WorkOrders.NAME),
    );

/** Which days an order was given. */
interface Days {
  readonly startsOn?: CalendarDate.CalendarDate;
  readonly dueOn?: CalendarDate.CalendarDate;
}

/** What of an order says how it is made. */
type Recipe = Pick<
  WorkOrder.WorkOrder,
  "variantId" | "quantity" | "billOfMaterialsId" | "routingId" | "choices"
>;

const inState = (
  order: WorkOrder.WorkOrder,
  allowed: ReadonlyArray<WorkOrder.Status>,
  command: string,
) => expecting(WorkOrder.ENTITY, order, allowed, command);

/** The plan that an order was released with. */
const planOf = ({ plan }: WorkOrder.WorkOrder) => Effect.orDie(Effect.fromOption(plan));

const serviceOf = ({
  repository,
  bills,
  routes,
  products,
  units,
  companies,
  recorder,
  registry,
  numbers,
  unitOfWork,
  ids,
  warehouses,
  reservations,
  arrivals,
  stock,
}: Effect.Success<typeof dependencies>): WorkOrders.Implementation => {
  const store = documents(WorkOrder.ENTITY, repository, recorder);
  const change = changer(store, companies, unitOfWork);

  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** Gives each line an id of its own. */
  const identified = <A extends object>(lines: ReadonlyArray<A>) =>
    Effect.forEach(
      lines,
      (line) => Effect.map(generate(WorkOrder.LineId), (id) => ({ ...line, id })),
      { concurrency: 1 },
    );

  /** What is made, which the business must make, and how much of it in its own unit. */
  const madeOf = Effect.fnUntraced(function* (
    variantId: Product.VariantId,
    quantity: Quantity.Quantity,
  ) {
    const found = yield* productsOf(products, [variantId]);
    const known = yield* unitsIn(units);
    const product = yield* Effect.fromResult(
      Rules.checkMade(found, known, { variantId, quantity }),
    );

    return {
      productId: product.id,
      quantity: yield* Effect.fromResult(
        Unit.convert(known, quantity, product.baseUnit, { packaging: product }),
      ),
    };
  });

  /** Refuses a warehouse that the company does not use. */
  const checkWarehouse = Effect.fnUntraced(function* (warehouseId: Location.WarehouseId) {
    const warehouse = yield* warehouses.get(warehouseId).pipe(asSystem("Warehouses"));
    const companyId = yield* Tenancy.currentCompany;
    yield* refuseIf(warehouse.companyId !== companyId || Audit.isArchived(warehouse), () =>
      Rules.violation("warehouse", "It is no active warehouse of the company", { warehouseId }),
    );
  });

  /** When the work is done; `None` when no routing is named and none is in effect. */
  const timeOf = (
    { variantId, quantity, routingId }: Recipe,
    when: Pick<LeadTime.Job, "from" | "due">,
  ) =>
    routes
      .leadTime({
        variantId,
        quantity,
        ...(Option.isSome(routingId) && { routingId: routingId.value }),
        ...when,
      })
      .pipe(
        Effect.asSome,
        Effect.catchTag("BusinessRuleViolation", (error) =>
          error.code === "manufacturing.no-routing" ? Effect.succeedNone : Effect.fail(error),
        ),
      );

  const explode = (
    { variantId, quantity, billOfMaterialsId, choices }: Recipe,
    on: CalendarDate.CalendarDate,
  ) =>
    bills.explode({
      variantId,
      quantity,
      on,
      choices,
      depth: "one",
      ...(Option.isSome(billOfMaterialsId) && { billOfMaterialsId: billOfMaterialsId.value }),
    });

  /**
   * The days of an order: the one that it was not given is worked out from the
   * other. What the order names is checked on the way.
   */
  const scheduled = Effect.fnUntraced(function* (
    recipe: Recipe,
    { startsOn, dueOn }: Days,
    today: CalendarDate.CalendarDate,
  ) {
    const time = yield* timeOf(
      recipe,
      startsOn === undefined && dueOn !== undefined ? { due: dueOn } : { from: startsOn ?? today },
    );
    const workedOut = (
      day: "startsOn" | "endsOn",
      otherwise: CalendarDate.CalendarDate,
    ): CalendarDate.CalendarDate =>
      Option.match(time, { onNone: () => otherwise, onSome: (each) => each[day] });
    const days = {
      startsOn: startsOn ?? (dueOn === undefined ? today : workedOut("startsOn", dueOn)),
      dueOn: dueOn ?? workedOut("endsOn", startsOn ?? today),
    };
    yield* Effect.fromResult(Ordering.checkDays(days));
    if (Option.isSome(recipe.billOfMaterialsId) || Array.isReadonlyArrayNonEmpty(recipe.choices)) {
      yield* explode(recipe, days.startsOn);
    }

    return days;
  });

  /** All that an order is released with, from the day that its work may start. */
  const planFor = Effect.fnUntraced(function* (
    order: WorkOrder.WorkOrder,
    on: CalendarDate.CalendarDate,
  ) {
    const explosion = yield* explode(order, on);
    const bill = yield* bills.get(explosion.billOfMaterialsId);
    yield* Effect.fromResult(Ordering.checkRevision(bill));
    yield* Effect.fromResult(Ordering.checkOrdered(bill));
    const leadTime = yield* timeOf(order, { from: on });
    const routing = yield* Effect.transposeOption(
      Option.map(leadTime, ({ routingId }) => routes.get(routingId)),
    );
    if (Option.isSome(routing)) {
      yield* Effect.fromResult(Ordering.checkRevision(routing.value));
    }
    const named = [order, ...explosion.lines, ...explosion.byProducts];
    const found = yield* productsOf(
      products,
      Array.dedupe(Array.map(named, ({ variantId }) => variantId)),
    );
    const { components, byProducts, ...plan } = yield* Effect.fromResult(
      Ordering.planned({ bill, explosion, routing, leadTime, products: found }),
    );

    return {
      ...plan,
      components: yield* identified(components),
      byProducts: yield* identified(byProducts),
    };
  });

  /**
   * What one of each thing that an order makes is to cost; nothing when
   * something that it takes has no cost.
   */
  const unitCostsFor = Effect.fnUntraced(function* (
    { variantId, quantity, choices }: WorkOrder.WorkOrder,
    { billOfMaterialsId, routingId, on, byProducts }: WorkOrder.Plan,
  ) {
    const rolled = yield* bills
      .rollUpCost({
        variantId,
        on,
        choices,
        billOfMaterialsId,
        ...(Option.isSome(routingId) && { routingId: routingId.value }),
      })
      .pipe(
        Effect.asSome,
        Effect.catchTag("BusinessRuleViolation", (error) =>
          error.code === "manufacturing.no-cost" ? Effect.succeedNone : Effect.fail(error),
        ),
      );
    if (Option.isNone(rolled)) return HashMap.empty<Product.VariantId, Money.Money>();
    const bill = yield* bills.get(billOfMaterialsId);
    const batch = yield* madeOf(variantId, bill.quantity);

    return Ordering.unitCostsOf({ variantId, quantity }, byProducts, batch.quantity, rolled.value);
  });

  /** A quantity of something that a plan names, in its product's own unit. */
  const inOwnUnit = Effect.fnUntraced(function* (
    { variantId }: Pick<WorkOrder.Component, "variantId">,
    quantity: Quantity.Quantity,
  ) {
    const found = yield* productsOf(products, [variantId]);
    const product = yield* Effect.fromResult(Rules.productIn(found, variantId));

    return yield* Effect.fromResult(
      Unit.convert(yield* unitsIn(units), quantity, product.baseUnit, { packaging: product }),
    );
  });

  /** The moves that take components for an order. */
  const takingFor = Effect.fnUntraced(function* (
    order: WorkOrder.WorkOrder,
    wanted: ReadonlyArray<Doing.Wanted>,
  ) {
    if (!Array.some(wanted, ({ component }) => component.isStocked)) return [];
    const { companyId, id: documentId } = order;
    const promised = yield* everyPage((page) =>
      reservations.find({ eq: { companyId, demand: "work-order", documentId } }, page),
    ).pipe(asSystem("Reservations"));

    return yield* Effect.fromResult(Doing.takingMoves(order, promised, wanted));
  });

  /** The moves that put what was made into stock. */
  const makingFor = Effect.fnUntraced(function* (
    order: WorkOrder.WorkOrder,
    outputs: ReadonlyArray<Doing.Output>,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(outputs)) return [];
    const { companyId, id: documentId, warehouseId } = order;
    const expected = yield* everyPage((page) =>
      arrivals.find({ eq: { companyId, supply: "work-order", documentId } }, page),
    ).pipe(asSystem("Arrivals"));
    const { defaults } = yield* warehouses.get(warehouseId).pipe(asSystem("Warehouses"));

    return Doing.makingMoves(order, expected, defaults.stock, outputs);
  });

  /** Gives up what is still reserved for an order, and expects nothing more of it. */
  const freeStock = Effect.fnUntraced(function* ({ companyId, id }: WorkOrder.WorkOrder) {
    const document = { companyId, documentId: id };
    yield* reservations
      .release({ ...document, demand: "work-order" })
      .pipe(asSystem("Reservations"));
    yield* arrivals
      .expect({ ...document, supply: "work-order", lines: [] })
      .pipe(asSystem("Arrivals"));
  });

  /** Posts what moves for an order, if anything does. */
  const post = Effect.fnUntraced(function* (
    { id, companyId }: WorkOrder.WorkOrder,
    kind: StockMove.Kind,
    lines: ReadonlyArray<StockMove.Line>,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(lines)) return Option.none<StockMove.PostingId>();
    yield* Effect.fromResult(Doing.checkMoves(lines));
    const posting = yield* stock
      .post({ companyId, kind, source: { kind: WorkOrder.ENTITY, id }, lines })
      .pipe(asSystem("Stock"));

    return Option.some(posting.id);
  });

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(WorkOrder.WorkOrderId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const { variantId, warehouseId } = input;
          const made = yield* madeOf(variantId, input.quantity);
          yield* checkWarehouse(warehouseId);
          const recipe = {
            variantId,
            quantity: made.quantity,
            billOfMaterialsId: given(input.billOfMaterialsId),
            routingId: given(input.routingId),
            choices: input.choices ?? [],
          };
          const days = yield* scheduled(recipe, input, yield* todayAt(company));

          return yield* store.insert(
            Ordering.created(
              new WorkOrder.WorkOrder({
                ...recipe,
                ...made,
                ...days,
                id,
                companyId,
                number: yield* numbers.next(companyId, WorkOrder.documentType),
                warehouseId,
                status: "planned",
                origin: given(input.origin),
                plan: Option.none(),
                progress: Option.none(),
                note: given(input.note),
                released: Option.none(),
                completed: Option.none(),
                cancelled: Option.none(),
                extensions: yield* registry.validate(WorkOrder.ENTITY, input.extensions ?? {}),
                audit: yield* Audit.created,
              }),
            ),
          );
        }),
      );
    }),
    get: (id) => repository.get(id),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(WorkOrder.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (
      id,
      { quantity, startsOn, dueOn, extensions, ...changes },
      version,
    ) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["planned"], "update");
          if (changes.warehouseId !== undefined) yield* checkWarehouse(changes.warehouseId);
          const made = yield* madeOf(current.variantId, quantity ?? current.quantity);
          const { variantId, billOfMaterialsId, routingId, choices } = {
            ...fieldsOf(current),
            ...changes,
          };
          const recipe = { variantId, billOfMaterialsId, routingId, choices, ...made };
          const isMoved = startsOn !== undefined || dueOn !== undefined;
          const days = yield* scheduled(
            recipe,
            isMoved
              ? {
                  ...(startsOn !== undefined && { startsOn }),
                  ...(dueOn !== undefined && { dueOn }),
                }
              : { startsOn: current.startsOn, dueOn: current.dueOn },
            yield* todayAt(company),
          );
          const added = yield* registry.validate(WorkOrder.ENTITY, extensions ?? {});

          return Ordering.updated(current, {
            ...changes,
            ...made,
            ...days,
            extensions: { ...current.extensions, ...added },
          });
        }),
      );
    }),
    release: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["planned"], "release");
          yield* checkWarehouse(current.warehouseId);
          const today = yield* todayAt(company);
          const plan = yield* planFor(current, current.startsOn > today ? current.startsOn : today);
          yield* reservations
            .request(Ordering.demandOf(current, plan))
            .pipe(asSystem("Reservations"));
          yield* arrivals
            .expect(Ordering.supplyOf(current, plan, yield* unitCostsFor(current, plan)))
            .pipe(asSystem("Arrivals"));

          return Ordering.released(current, plan, {
            ...(yield* Audit.stamp),
            reason: Option.none(),
          });
        }),
      );
    }),
    consume: Effect.fnUntraced(function* (id, { lines } = {}, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["released", "in-progress", "completed"], "consume");
          const plan = yield* planOf(current);
          const wanted = yield* lines === undefined
            ? Effect.fromResult(Doing.restOf(current, plan))
            : Effect.forEach(
                lines,
                Effect.fnUntraced(function* ({ lineId, quantity, lotId, locationId }) {
                  const component = yield* Effect.fromResult(Doing.lineIn(plan.components, lineId));

                  return {
                    component,
                    quantity: yield* inOwnUnit(component, quantity),
                    lotId: given(lotId),
                    locationId: given(locationId),
                  };
                }),
                { concurrency: 1 },
              );
          const moves = yield* takingFor(current, wanted);

          return Doing.consumed(current, wanted, yield* post(current, "production-consume", moves));
        }),
      );
    }),
    report: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["released", "in-progress", "completed"], "report");

          return yield* Effect.fromResult(Doing.reported(current, yield* planOf(current), input));
        }),
      );
    }),
    produce: Effect.fnUntraced(function* (id, input, version) {
      yield* Effect.fromResult(Doing.checkMade(input));
      const { lines = [], byProducts = [], scrapped, takesComponents = false } = input;
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["released", "in-progress"], "produce");
          const plan = yield* planOf(current);
          const good = yield* Effect.forEach(
            lines,
            Effect.fnUntraced(function* (line) {
              const { amount } = yield* inOwnUnit(current, line.quantity);

              return { output: { ...line, lineId: id, variantId: current.variantId }, amount };
            }),
            { concurrency: 1 },
          );
          const others = yield* Effect.forEach(
            byProducts,
            Effect.fnUntraced(function* (line) {
              const byProduct = yield* Effect.fromResult(
                Doing.lineIn(plan.byProducts, line.lineId),
              );

              return {
                byProduct,
                output: { ...line, variantId: byProduct.variantId },
                quantity: yield* inOwnUnit(byProduct, line.quantity),
              };
            }),
            { concurrency: 1 },
          );
          const bad =
            scrapped === undefined ? Decimal.zero : (yield* inOwnUnit(current, scrapped)).amount;
          const made = BigDecimal.sumAll(Array.map(good, ({ amount }) => amount));
          const wanted = takesComponents
            ? yield* Effect.fromResult(
                Doing.usedBy(yield* unitsIn(units), current, plan, BigDecimal.sum(made, bad)),
              )
            : [];
          const outputs = [
            ...(plan.isStocked ? Array.map(good, ({ output }) => output) : []),
            ...Array.map(
              Array.filter(others, ({ byProduct }) => byProduct.isStocked),
              ({ output }) => output,
            ),
          ];
          const moves = [
            ...(yield* takingFor(current, wanted)),
            ...(yield* makingFor(current, outputs)),
          ];

          return Doing.produced(
            current,
            {
              good: made,
              scrapped: bad,
              byProducts: Array.map(others, ({ byProduct, quantity }) => ({
                lineId: byProduct.id,
                variantId: byProduct.variantId,
                quantity,
              })),
              wanted,
            },
            yield* post(current, "production-output", moves),
          );
        }),
      );
    }),
    complete: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["in-progress"], "complete");
          yield* freeStock(current);

          return Doing.completed(current, {
            ...(yield* Audit.stamp),
            reason: Option.none(),
          });
        }),
      );
    }),
    cancel: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["planned", "released"], "cancel");
          if (current.status === "released") yield* freeStock(current);

          return Ordering.cancelled(current, {
            ...(yield* Audit.stamp),
            reason: given(reason),
          });
        }),
      );
    }),
  };
};

/** What `WorkOrders` calls. */
export const workOrders = Effect.map(dependencies, serviceOf);
