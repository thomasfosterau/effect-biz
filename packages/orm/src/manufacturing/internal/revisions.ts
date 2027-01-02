/** What the services of bills of materials and of routings do alike, over the store of either. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import { productsOf } from "../../catalogue/internal/reads.js";
import type { productsAs } from "../../catalogue/internal/reading.js";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import { Revisions, Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import {
  changer,
  documents,
  everyPage,
  expecting,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";

type Revised = Parameters<typeof Revisions.inEffect>[0][number];

/** What is asked of a store of either. */
interface Asked {
  readonly eq: {
    readonly companyId: Tenancy.CompanyId;
    readonly variantId?: Product.VariantId;
    readonly status?: "active";
  };
  readonly in?: { readonly variantId: ReadonlyArray<Product.VariantId> };
  readonly archived?: "include";
  readonly sort?: ReadonlyArray<{ readonly field: "revision"; readonly direction: "desc" }>;
}

/** A store of revisions. */
interface Store<A extends Revised, K extends string> extends Omit<Repository.Port<A, K>, "find"> {
  readonly find: (
    query: Asked,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<A, K>["find"]>;
}

/** What finds revisions by nothing that a caller wrote. */
const finding =
  <A extends Revised>({ find }: Pick<Store<A, string>, "find">) =>
  (query: Asked, request?: Page.Request) =>
    find(query, request).pipe(Effect.catchTag("ValidationError", Effect.die));

/** What a question is about: a revision that it names, or the one in effect on a day. */
interface Sought<K extends string> {
  readonly variantId: Product.VariantId;
  readonly id: Option.Option<K>;
  readonly on: CalendarDate.CalendarDate;
}

/** Reads which revisions count. */
export const reading = <A extends Revised, K extends string>(
  entity: string,
  repository: Pick<Store<A, K>, "find" | "getMany">,
) => {
  const find = finding(repository);
  /** Every active one of these variants in a company, whatever its days. */
  const activeOf = (
    companyId: Tenancy.CompanyId,
    variantIds: ReadonlyArray<Product.VariantId>,
  ): Effect.Effect<ReadonlyArray<A>, BizError.Unavailable, Tenancy.TenantContext> =>
    Array.isReadonlyArrayNonEmpty(variantIds)
      ? everyPage((page) =>
          find({ eq: { companyId, status: "active" }, in: { variantId: variantIds } }, page),
        )
      : Effect.succeed([]);
  return {
    activeOf,
    /**
     * Reads what these questions are about, and gives the answer to each of
     * them: the revision. One that another company or variant has is not found,
     * and `missing` is what to refuse with where none is in effect.
     */
    sought: Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      questions: ReadonlyArray<Sought<K>>,
      missing: (variantId: Product.VariantId) => BizError.BusinessRuleViolation,
    ) {
      const named = yield* repository.getMany(
        Array.dedupe(Array.getSomes(Array.map(questions, ({ id }) => id))),
      );
      const unnamed = Array.filter(questions, ({ id }) => Option.isNone(id));
      const active = yield* activeOf(
        companyId,
        Array.dedupe(Array.map(unnamed, ({ variantId }) => variantId)),
      );

      return ({
        id: asked,
        variantId,
        on,
      }: Sought<K>): Result.Result<A, BizError.NotFound | BizError.BusinessRuleViolation> =>
        Option.match(asked, {
          onNone: () =>
            Result.fromOption(
              Revisions.inEffect(
                Array.filter(active, (one) => one.variantId === variantId),
                on,
              ),
              () => missing(variantId),
            ),
          onSome: (id) =>
            Result.fromOption(
              Array.findFirst(
                named,
                (one): boolean =>
                  one.id === id && one.companyId === companyId && one.variantId === variantId,
              ),
              () => new BizError.NotFound({ entity, id }),
            ),
        });
    }),
    /** Each of these variants' revision in the company that is in effect on a day. */
    inEffect: (
      companyId: Tenancy.CompanyId,
      variantIds: ReadonlyArray<Product.VariantId>,
      on: CalendarDate.CalendarDate,
    ) =>
      Effect.map(activeOf(companyId, variantIds), (found) =>
        Array.getSomes(
          Array.map(Record.values(Array.groupBy(found, (each): string => each.variantId)), (each) =>
            Revisions.inEffect(each, on),
          ),
        ),
      ),
  };
};

/** What every draft has. */
interface Fresh<K> extends Omit<Revised, "id"> {
  readonly id: K;
  readonly productId: Product.ProductId;
}

/** What the commands that both have are made with. */
interface Options<A extends Revised, K extends A["id"] & string, P, E, R> {
  readonly entity: string;
  readonly repository: Store<A, K>;
  readonly recorder: EventRecorder.EventRecorder["Service"];
  readonly companies: Company.CompanyRepository["Service"];
  readonly products: Effect.Success<ReturnType<typeof productsAs>>;
  readonly unitOfWork: UnitOfWork.UnitOfWork["Service"];
  /** A new id. */
  readonly nextId: Effect.Effect<K>;
  readonly decide: ReturnType<typeof Revisions.decisions<A, P>>;
  readonly events: {
    readonly [Kind in "Archived" | "Restored"]: DomainEvent.DomainEvent<string, P, unknown>;
  };
  readonly payloadOf: (revision: A) => P;
  /** Refuses what can't be made as it says, from a day on, or for good while it has none. */
  readonly verify: (
    revision: A,
    from: Option.Option<CalendarDate.CalendarDate>,
  ) => Effect.Effect<void, E, R>;
}

/** The commands that both have. */
export const revisions = <A extends Revised, K extends A["id"] & string, P, E, R>({
  entity,
  repository,
  recorder,
  companies,
  products,
  unitOfWork,
  nextId,
  decide,
  events,
  payloadOf,
  verify,
}: Options<A, K, P, E, R>) => {
  const store = documents(entity, repository, recorder);
  const change = changer(store, companies, unitOfWork);
  const find = finding(repository);
  const inState = (revision: A, allowed: ReadonlyArray<BillOfMaterials.Status>, command: string) =>
    expecting(entity, revision, allowed, command);

  /** The next revision for a company's variant. A unique index refuses one that is taken meanwhile. */
  const nextRevision = (companyId: Tenancy.CompanyId, variantId: Product.VariantId) =>
    Effect.map(
      find(
        {
          eq: { companyId, variantId },
          archived: "include",
          sort: [{ field: "revision", direction: "desc" }],
        },
        { limit: 1 },
      ),
      ({ items }) =>
        Option.match(Array.head(items), { onNone: () => 1, onSome: (last) => last.revision + 1 }),
    );

  /** One put into effect, for some days from today on unless it says. */
  const inEffectFrom = Effect.fnUntraced(function* (
    current: A,
    company: Company.Company,
    { from: day, until }: BillOfMaterials.ActivateInput,
  ) {
    const from = day ?? (yield* todayAt(company));
    const decided = yield* Effect.fromResult(
      decide.activated(current, from, Option.fromUndefinedOr(until)),
    );
    yield* verify(decided.next, Option.some(from));

    return decided;
  });

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: K, version?: number) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["draft", "obsolete"], verb);
          const stored = yield* repository[verb](id, current.audit.version);
          const event = verb === "archive" ? events.Archived : events.Restored;
          yield* store
            .record(stored, [happened(event, payloadOf(stored))])
            .pipe(Tenancy.withCompany(stored.companyId));

          return stored;
        }),
      );
    });

  return {
    /** Drafts the current company's next one of a variant, from what `build` makes of what every one has, and puts it into effect if that is asked for. */
    draft: Effect.fnUntraced(function* <E2, R2>(
      variantId: Product.VariantId,
      build: (fresh: Fresh<K>) => Effect.Effect<A, E2, R2>,
      activate?: BillOfMaterials.ActivateInput,
    ) {
      const id = yield* nextId;
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const found = yield* productsOf(products, [variantId]);
          const { id: productId } = yield* Effect.fromResult(Rules.productIn(found, variantId));
          const next = yield* build({
            id,
            companyId,
            variantId,
            productId,
            revision: yield* nextRevision(companyId, variantId),
            status: "draft",
            validFrom: Option.none(),
            validUntil: Option.none(),
            audit: yield* Audit.created,
          });
          const drafted = decide.drafted(next);
          if (activate === undefined) {
            yield* verify(next, Option.none());
            return yield* store.insert(drafted);
          }
          const activated = yield* inEffectFrom(next, company, activate);

          return yield* store.insert({
            next: activated.next,
            events: [...drafted.events, ...activated.events],
          });
        }),
      );
    }),
    /** Changes a draft. */
    redraft: <E2, R2>(
      id: K,
      changes: (current: A) => Effect.Effect<Partial<A>, E2, R2>,
      version?: number,
    ) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "update");
          const decided = decide.updated(current, yield* changes(current));
          yield* verify(decided.next, Option.none());

          return decided;
        }),
      ),
    revise: Effect.fnUntraced(function* (id: K, version?: number) {
      const next = yield* nextId;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          const revision = yield* nextRevision(current.companyId, current.variantId);
          const audit = yield* Audit.created;
          return yield* store
            .insert(decide.revised(current, { id: next, revision, audit }))
            .pipe(Tenancy.withCompany(current.companyId));
        }),
      );
    }),
    activate: Effect.fnUntraced(function* (
      id: K,
      days: BillOfMaterials.ActivateInput = {},
      version?: number,
    ) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "active"], "activate");
          return yield* inEffectFrom(current, company, days);
        }),
      );
    }),
    retire: Effect.fnUntraced(function* (id: K, version?: number) {
      return yield* change(store.load(id, version), (current) =>
        Effect.as(inState(current, ["active"], "retire"), decide.retired(current)),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};
