/** What `BillsOfMaterials` does, over its store. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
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
  Rules,
} from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import {
  changer,
  documents,
  everyPage,
  expecting,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { billStore } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: billStore,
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

const inState = (
  bill: BillOfMaterials.BillOfMaterials,
  allowed: ReadonlyArray<BillOfMaterials.Status>,
  command: string,
) => expecting(BillOfMaterials.ENTITY, bill, allowed, command);

const serviceOf = ({
  repository,
  products,
  units,
  costs,
  companies,
  recorder,
  registry,
  unitOfWork,
  ids,
}: Effect.Success<typeof dependencies>): BillsOfMaterials.Implementation => {
  const store = documents(BillOfMaterials.ENTITY, repository, recorder);
  const change = changer(store, companies, unitOfWork);

  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** The next revision of a company's bills of a variant. A unique index refuses one that is taken meanwhile. */
  const nextRevision = (companyId: Tenancy.CompanyId, variantId: Product.VariantId) =>
    repository
      .find(
        {
          eq: { companyId, variantId },
          archived: "include",
          sort: [{ field: "revision", direction: "desc" }],
        },
        { limit: 1 },
      )
      .pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map(({ items }) =>
          Option.match(Array.head(items), { onNone: () => 1, onSome: (last) => last.revision + 1 }),
        ),
      );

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
      const beneath = yield* everyPage((page) =>
        repository.find(
          { eq: { companyId: made.companyId, status: "active" }, in: { variantId: level } },
          page,
        ),
      ).pipe(Effect.catchTag("ValidationError", Effect.die));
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

  /** Each of these variants' bill in the company that is in effect on a day. */
  const inEffect = (
    companyId: Tenancy.CompanyId,
    variantIds: ReadonlyArray<Product.VariantId>,
    on: CalendarDate.CalendarDate,
  ) =>
    Array.isReadonlyArrayNonEmpty(variantIds)
      ? everyPage((page) =>
          repository.find(
            { eq: { companyId, status: "active" }, in: { variantId: variantIds } },
            page,
          ),
        ).pipe(
          Effect.catchTag("ValidationError", Effect.die),
          Effect.map((found) =>
            Array.getSomes(
              Array.map(Record.values(Array.groupBy(found, ({ variantId }) => variantId)), (each) =>
                BillOfMaterials.inEffect(each, on),
              ),
            ),
          ),
        )
      : Effect.succeed([]);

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
    const bill =
      billOfMaterialsId === undefined
        ? yield* Effect.flatMap(inEffect(companyId, [variantId], on), (bills) =>
            Effect.fromOption(Array.head(bills)).pipe(
              Effect.mapError(() =>
                Rules.violation("no-bill", "Nothing says how it is made on that day", {
                  variantId,
                }),
              ),
            ),
          )
        : yield* Effect.filterOrFail(
            repository.get(billOfMaterialsId),
            (one) => one.companyId === companyId && one.variantId === variantId,
            () => new BizError.NotFound({ entity: BillOfMaterials.ENTITY, id: billOfMaterialsId }),
          );
    const bills = yield* beneath(asked, byVariant([bill]), [bill], goesOn);
    const found = yield* productsOf(
      products,
      Array.flatMap(Array.fromIterable(HashMap.values(bills)), Rules.variantsOf),
    );
    const recipes: Recipes = { bills, products: found, units: yield* unitsIn(units) };

    return { ...asked, bill, recipes };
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

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: BillOfMaterials.BillOfMaterialsId, version?: number) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["draft", "obsolete"], verb);
          const stored = yield* repository[verb](id, current.audit.version);
          const event =
            verb === "archive" ? BillOfMaterialsEvent.Archived : BillOfMaterialsEvent.Restored;
          yield* store
            .record(stored, [happened(event, BillOfMaterialsEvent.payloadOf(stored))])
            .pipe(Tenancy.withCompany(stored.companyId));

          return stored;
        }),
      );
    });

  return {
    create: Effect.fnUntraced(function* ({ variantId, ...input }) {
      const id = yield* generate(BillOfMaterials.BillOfMaterialsId);
      const components = yield* componentsOf(input.components ?? []);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          yield* companies.get(companyId);
          const found = yield* productsOf(products, [variantId]);
          const { id: productId } = yield* Effect.fromResult(Rules.productIn(found, variantId));
          const bill = new BillOfMaterials.BillOfMaterials({
            id,
            companyId,
            variantId,
            productId,
            revision: yield* nextRevision(companyId, variantId),
            status: "draft",
            quantity: input.quantity,
            isPhantom: input.isPhantom ?? false,
            components,
            byProducts: input.byProducts ?? [],
            note: given(input.note),
            validFrom: Option.none(),
            validUntil: Option.none(),
            extensions: yield* registry.validate(BillOfMaterials.ENTITY, input.extensions ?? {}),
            audit: yield* Audit.created,
          });
          yield* verify(bill, Option.none());

          return yield* store.insert(Rules.decide.drafted(bill));
        }),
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
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "update");
          const added = yield* registry.validate(BillOfMaterials.ENTITY, extensions ?? {});
          const decided = Rules.decide.updated(current, {
            ...changes,
            ...replaced,
            extensions: { ...current.extensions, ...added },
          });
          yield* verify(decided.next, Option.none());

          return decided;
        }),
      );
    }),
    revise: Effect.fnUntraced(function* (id, version) {
      const next = yield* generate(BillOfMaterials.BillOfMaterialsId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          const revision = yield* nextRevision(current.companyId, current.variantId);
          const audit = yield* Audit.created;
          return yield* store
            .insert(Rules.decide.revised(current, { id: next, revision, audit }))
            .pipe(Tenancy.withCompany(current.companyId));
        }),
      );
    }),
    activate: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "active"], "activate");
          const from = input.from ?? (yield* todayAt(company));
          const decided = yield* Effect.fromResult(
            Rules.decide.activated(current, from, given(input.until)),
          );
          yield* verify(decided.next, Option.some(from));

          return decided;
        }),
      );
    }),
    retire: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.as(inState(current, ["active"], "retire"), Rules.decide.retired(current)),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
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

      return yield* Effect.fromResult(
        Costing.rollUp({ recipes, bought, currency, choices, on }, bill),
      );
    }),
  };
};

/** What `BillsOfMaterials` calls. */
export const billsOfMaterials = Effect.map(dependencies, serviceOf);
