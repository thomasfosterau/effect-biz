/** What `BillsOfMaterials` does, over its store. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import { productsOf, unitsIn } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as BillOfMaterialsEvent from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterialsEvent";
import type * as Explosion from "@thomasfosterau/effect-biz/manufacturing/Explosion";
import type * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import {
  Costing,
  Exploding,
  RoutingRules,
  Rules,
} from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import { everyPage, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import { reading, revisions } from "./revisions.js";
import { billStore, routingStore, workCentreStore } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: billStore,
    routings: routingStore,
    centres: workCentreStore,
    products: ProductRepository.ProductRepository,
    units: UnitRepository.UnitRepository,
    costs: ProductCosts.ProductCosts,
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
    registry: Extension.ExtensionRegistry,
    unitOfWork: UnitOfWork.UnitOfWork,
    ids: Id.IdGenerator,
  },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

const unscrapped = new Percentage.Percentage({ value: Decimal.zero });

type Recipes = Parameters<typeof Exploding.explode>[0];

const byVariant = (bills: ReadonlyArray<BillOfMaterials.BillOfMaterials>): Recipes["bills"] =>
  HashMap.fromIterable(Array.map(bills, (bill) => [bill.variantId, bill] as const));

const serviceOf = ({
  repository,
  routings,
  centres,
  products,
  units,
  costs,
  companies,
  recorder,
  registry,
  unitOfWork,
  ids,
}: Effect.Success<typeof dependencies>): BillsOfMaterials.Implementation => {
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  const { activeOf, inEffect, sought } = reading(BillOfMaterials.ENTITY, repository);
  const ofRoutings = reading(Routing.ENTITY, routings);

  /**
   * Refuses what makes a variant out of these others, when it is a part of one
   * of them by any bill of the company's that is in effect on a day or after
   * it. For no day, as of a draft, only bills in effect for good count: it may
   * start after the others. It reads the bills of a level at a time.
   */
  const refuseCycle = (
    made: Pick<BillOfMaterials.BillOfMaterials, "companyId" | "variantId">,
    level: ReadonlyArray<Product.VariantId>,
    from: Option.Option<CalendarDate.CalendarDate>,
    seen: HashSet.HashSet<Product.VariantId> = HashSet.empty(),
  ): Effect.Effect<
    void,
    BizError.BusinessRuleViolation | BizError.Unavailable,
    Tenancy.TenantContext
  > => {
    if (Array.contains(level, made.variantId)) return Effect.fail(Rules.cycle(made.variantId));
    if (!Array.isReadonlyArrayNonEmpty(level)) return Effect.void;
    return Effect.gen(function* () {
      const beneath = yield* activeOf(made.companyId, level);
      const known = HashSet.union(seen, HashSet.fromIterable(level));
      const used = Array.flatMap(
        Array.filter(beneath, (bill) => Rules.isStillUsed(bill, from)),
        Rules.usedBy,
      );
      const next = Array.filter(Array.dedupe(used), (id) => !HashSet.has(known, id));
      yield* refuseCycle(made, next, from, known);
    });
  };

  /** Refuses a bill that the catalogue can't make, or that would be part of itself (see {@link refuseCycle}). */
  const verify = Effect.fnUntraced(function* (
    bill: BillOfMaterials.BillOfMaterials,
    from: Option.Option<CalendarDate.CalendarDate>,
  ) {
    const found = yield* productsOf(products, Rules.variantsOf(bill));
    yield* Effect.fromResult(Rules.check(bill, found, yield* unitsIn(units)));
    yield* refuseCycle(bill, Rules.usedBy(bill), from);
  });

  const { draft, redraft, ...lifecycle } = revisions({
    entity: BillOfMaterials.ENTITY,
    repository,
    recorder,
    companies,
    products,
    unitOfWork,
    nextId: generate(BillOfMaterials.BillOfMaterialsId),
    decide: Rules.decide,
    events: BillOfMaterialsEvent,
    payloadOf: BillOfMaterialsEvent.payloadOf,
    verify,
  });

  /**
   * The bills by which what these use is made, however far down, by a read for
   * each level. Below those that `goesOn` refuses it reads no more.
   */
  const beneath = (
    asked: { readonly companyId: Tenancy.CompanyId; readonly on: CalendarDate.CalendarDate },
    found: Recipes["bills"],
    level: ReadonlyArray<BillOfMaterials.BillOfMaterials>,
    goesOn: (bill: BillOfMaterials.BillOfMaterials) => boolean,
  ): Effect.Effect<Recipes["bills"], BizError.Unavailable, Tenancy.TenantContext> => {
    const used = Array.dedupe(Array.flatMap(level, Rules.usedBy));
    const wanted = Array.filter(used, (id) => !HashMap.has(found, id));
    return Array.isReadonlyArrayNonEmpty(wanted)
      ? Effect.flatMap(inEffect(asked.companyId, wanted, asked.on), (bills) =>
          beneath(
            asked,
            HashMap.union(found, byVariant(bills)),
            Array.filter(bills, goesOn),
            goesOn,
          ),
        )
      : Effect.succeed(found);
  };

  /** The day a question is for: the one given, or today in the current company's time zone. */
  const dayOf = Effect.fnUntraced(function* (on?: CalendarDate.CalendarDate) {
    const company = yield* companies.get(yield* Tenancy.currentCompany);
    const today = yield* todayAt(company);

    return { company, companyId: company.id, on: on ?? today };
  });

  /** The bill that a question is about, and all that its answer needs to be worked out. */
  const recipesFor = Effect.fnUntraced(function* (
    { variantId, billOfMaterialsId, on: day }: Explosion.CostInput,
    goesOn: (bill: BillOfMaterials.BillOfMaterials) => boolean,
  ) {
    const asked = yield* dayOf(day);
    const { companyId, on } = asked;
    const question = { id: given(billOfMaterialsId), variantId, on };
    const answer = yield* sought(companyId, [question], () =>
      Rules.violation("no-bill", "Nothing says how it is made on that day", { variantId }),
    );
    const bill = yield* Effect.fromResult(answer(question));
    const bills = yield* beneath(asked, byVariant([bill]), [bill], goesOn);
    const found = yield* productsOf(
      products,
      Array.flatMap(Array.fromIterable(HashMap.values(bills)), Rules.variantsOf),
    );
    const recipes: Recipes = { bills, products: found, units: yield* unitsIn(units) };

    return { ...asked, bill, recipes };
  });

  /** The work of what these bills make, with what the work centres cost: by the routing named for the one on top, and for the rest by those in effect. */
  const workFor = Effect.fnUntraced(function* (
    { variantId, routingId }: Explosion.CostInput,
    { bills }: Recipes,
    {
      companyId,
      on,
    }: { readonly companyId: Tenancy.CompanyId; readonly on: CalendarDate.CalendarDate },
  ) {
    const current = yield* ofRoutings.inEffect(
      companyId,
      Array.fromIterable(HashMap.keys(bills)),
      on,
    );
    const question = { id: given(routingId), variantId, on };
    const answer = yield* ofRoutings.sought(companyId, [question], RoutingRules.unrouted);
    const named = routingId === undefined ? [] : [yield* Effect.fromResult(answer(question))];
    const counted = [...current, ...named];
    const used = yield* centres.getMany(
      Array.dedupe(Array.flatMap(counted, RoutingRules.centresOf)),
    );

    return {
      routings: HashMap.fromIterable(Array.map(counted, (one) => [one.variantId, one] as const)),
      centres: RoutingRules.centresById(used),
    };
  });

  /** The uses of some variants, a level at a time. What was found already is not followed again. */
  const usesOf = (
    asked: { readonly companyId: Tenancy.CompanyId; readonly on: CalendarDate.CalendarDate },
    used: ReadonlyArray<Product.VariantId>,
    depth: "all" | "one",
    level = 1,
    seen: HashSet.HashSet<Product.VariantId> = HashSet.empty(),
  ): Effect.Effect<ReadonlyArray<Explosion.Use>, BizError.Unavailable, Tenancy.TenantContext> =>
    Effect.gen(function* () {
      const { companyId, on } = asked;
      const users = yield* everyPage((page) =>
        repository.find({ eq: { companyId, status: "active" }, componentVariantIds: used }, page),
      ).pipe(Effect.catchTag("ValidationError", Effect.die));
      const made = Array.dedupe(Array.map(users, ({ variantId }) => variantId));
      // A bill that uses it may be one that another has taken over from.
      const current = yield* inEffect(companyId, made, on);
      const uses = Array.flatMap(current, Exploding.usesIn(used, level));
      const known = HashSet.union(seen, HashSet.fromIterable(used));
      const next = Array.filter(
        Array.dedupe(Array.map(uses, ({ variantId }) => variantId)),
        (id) => !HashSet.has(known, id),
      );
      const further =
        depth === "all" && Array.isReadonlyArrayNonEmpty(next)
          ? yield* usesOf(asked, next, depth, level + 1, known)
          : [];

      return Array.appendAll(uses, further);
    });

  const componentsOf = (components: BillOfMaterials.Components) =>
    Effect.forEach(
      components,
      Effect.fnUntraced(function* ({ id, scrap, isOptional, alternates, operation, ...used }) {
        return {
          ...used,
          id: id ?? (yield* generate(BillOfMaterials.ComponentId)),
          scrap: scrap ?? unscrapped,
          isOptional: isOptional ?? false,
          alternates: alternates ?? [],
          operation: given(operation),
        };
      }),
      { concurrency: 1 },
    );

  return {
    create: Effect.fnUntraced(function* ({ variantId, ...input }) {
      const components = yield* componentsOf(input.components ?? []);
      return yield* draft(variantId, (fresh) =>
        Effect.map(
          registry.validate(BillOfMaterials.ENTITY, input.extensions ?? {}),
          (extensions) =>
            new BillOfMaterials.BillOfMaterials({
              ...fresh,
              quantity: input.quantity,
              isPhantom: input.isPhantom ?? false,
              components,
              byProducts: input.byProducts ?? [],
              note: given(input.note),
              extensions,
            }),
        ),
      );
    }),
    get: (id) => repository.get(id),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(BillOfMaterials.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { components, extensions, ...changes }, version) {
      const replaced =
        components === undefined ? {} : { components: yield* componentsOf(components) };
      return yield* redraft(
        id,
        (current) =>
          Effect.map(registry.validate(BillOfMaterials.ENTITY, extensions ?? {}), (added) => ({
            ...changes,
            ...replaced,
            extensions: { ...current.extensions, ...added },
          })),
        version,
      );
    }),
    ...lifecycle,
    explode: Effect.fnUntraced(function* (input) {
      const { bill, recipes, on } = yield* recipesFor(
        input,
        ({ isPhantom }) => isPhantom || input.depth !== "one",
      );
      return yield* Effect.fromResult(Exploding.explode(recipes, bill, input, on));
    }),
    whereUsed: Effect.fnUntraced(function* ({ variantId, on: day, depth = "all" }) {
      const asked = yield* dayOf(day);
      const uses = yield* usesOf(asked, [variantId], depth);

      return { on: asked.on, uses };
    }),
    rollUpCost: Effect.fnUntraced(function* (input) {
      const { bill, recipes, on, company } = yield* recipesFor(input, () => true);
      const currency = company.baseCurrency;
      const named = Array.flatMap(Array.fromIterable(HashMap.values(recipes.bills)), Rules.usedBy);
      const bought = yield* costs.costs({
        variantIds: Array.filter(Array.dedupe(named), (id) => !HashMap.has(recipes.bills, id)),
        currency,
        on,
      });
      const choices = input.choices ?? [];
      const work = yield* workFor(input, recipes, { companyId: company.id, on });

      return yield* Effect.fromResult(
        Costing.rollUp({ recipes, bought, ...work, currency, choices, on }, bill),
      );
    }),
  };
};

/** What `BillsOfMaterials` calls. */
export const billsOfMaterials = Effect.map(dependencies, serviceOf);
