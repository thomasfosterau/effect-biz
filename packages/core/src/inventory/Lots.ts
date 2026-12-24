/**
 * The lot service: what is known of lots and serial numbers, and where they
 * came from and went.
 *
 * A lot is registered with the first move of it, or before that. When goods
 * are made of a lot, the lots that came of them are traced with it.
 *
 * See {@link Lots} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { patched } from "../catalogue/internal/service.js";
import { authorizing, documents, happened, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import { bookkeeping, rowsOf } from "./internal/books.js";
import { violation } from "./internal/service.js";
import * as Lot from "./Lot.js";
import * as LotEvent from "./LotEvent.js";
import type * as LotRepository from "./LotRepository.js";
import type * as Stock from "./Stock.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";

const verbs = ["read", "register", "update"] as const;

/** What a caller may do with lots. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockLot::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-lot", Verb> = Authorization.catalogue({
  resource: "stock-lot",
  entityType: Lot.ENTITY,
  verbs,
});

/** Which way to trace: to what a lot was made of, or to what became of it. */
export const Direction = Schema.Literals(["backward", "forward"]);

/** Which way to trace. */
export type Direction = typeof Direction.Type;

/** Where a lot came from or went, with every lot on the way. */
export const Trace = Schema.Struct({
  /** The lot asked for, and those it was made of or that were made of it. */
  lots: Schema.Array(Lot.Lot),
  /**
   * Their moves in or out of the warehouses that way: the receipts they came
   * with, or the shipments they left with, and what was made of what.
   */
  moves: Schema.Array(StockMove.StockMove),
});

/** Where a lot came from or went. */
export type Trace = typeof Trace.Type;

/** The lot service's shape. */
export interface Service {
  /**
   * Registers a lot or serial number of the current company's before anything
   * of it moves. A code that another of the variant's has is `AlreadyExists`.
   */
  readonly register: (
    input: Lot.RegisterInput,
  ) => Effect.Effect<
    Lot.Lot,
    Stock.ChangeError | BizError.AlreadyExists,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes what is known of a lot. */
  readonly update: (
    id: Lot.LotId,
    input: Lot.UpdateInput,
    version?: number,
  ) => Effect.Effect<Lot.Lot, Parties.CommandError, Parties.CallContext>;
  /** The lot with this id. */
  readonly get: (
    id: Lot.LotId,
  ) => Effect.Effect<
    Lot.Lot,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match: with `expiresBy`, those that expire soon or have. */
  readonly find: (
    query: LotRepository.LotQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Lot.Lot>, Stock.FindError, Parties.CallContext>;
  /**
   * Follows a lot back to the receipts of it and of what it was made of, or
   * on to the shipments of it and of what was made of it. What went into and
   * came out of production is of one batch when the moves name one document.
   */
  readonly trace: (
    id: Lot.LotId,
    direction: Direction,
  ) => Effect.Effect<
    Trace,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
}

/**
 * The {@link Lots} service.
 *
 * @example
 * ```ts
 * import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
 *
 * console.log(Lots.actions.action("register")); // "stock-lot:register"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Lots extends Context.Service<Lots, Service>()("@effect-biz/inventory/Lots/Lots") {}

const dependencies = Effect.all(
  {
    books: bookkeeping,
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const isOutside = (place: StockMove.StockMove["from"]) => !StockRecord.isLocation(place);

const sourcesOf = (moves: ReadonlyArray<StockMove.StockMove>) =>
  Arr.dedupe(
    Arr.flatMap(moves, ({ source }) => Option.toArray(Option.map(source, ({ id }) => id))),
  );

const serviceOf = ({
  books,
  unitOfWork,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const store = documents(Lot.ENTITY, books.lots, books.recorder);

  /** The moves that cross the edge of the warehouses, the way that is traced. */
  const crossing = (direction: Direction, lotIds: ReadonlyArray<Lot.LotId>) =>
    Effect.map(
      rowsOf((page) => books.moves.find({ lotIds, sort: [{ field: "id" }] }, page)),
      Arr.filter(({ from, to }) => isOutside(direction === "backward" ? from : to)),
    );

  /** Those lots, and what they were made of or was made of them, however far. */
  const follow = (
    direction: Direction,
    lotIds: ReadonlyArray<Lot.LotId>,
    seen: ReadonlyArray<Lot.LotId>,
  ): Effect.Effect<
    {
      readonly lotIds: ReadonlyArray<Lot.LotId>;
      readonly moves: ReadonlyArray<StockMove.StockMove>;
    },
    BizError.Unavailable,
    Tenancy.TenantContext
  > =>
    Effect.gen(function* () {
      const moves = yield* crossing(direction, lotIds);
      const [here, there] =
        direction === "backward"
          ? (["production-output", "production-consume"] as const)
          : (["production-consume", "production-output"] as const);
      const sources = sourcesOf(Arr.filter(moves, ({ kind }) => kind === here));
      const known = Arr.dedupe([...seen, ...lotIds]);
      if (!Arr.isReadonlyArrayNonEmpty(sources)) return { lotIds: known, moves };
      const related = yield* rowsOf((page) =>
        books.moves.find({ eq: { kind: there }, sourceIds: sources }, page),
      );
      const next = Arr.filter(
        Arr.dedupe(Arr.flatMap(related, ({ lotId }) => Option.toArray(lotId))),
        (id) => !Arr.contains(known, id),
      );
      if (!Arr.isReadonlyArrayNonEmpty(next)) return { lotIds: known, moves };
      const rest = yield* follow(direction, next, known);
      return { lotIds: rest.lotIds, moves: [...moves, ...rest.moves] };
    });

  return {
    register: Effect.fn("Lots.register")(function* (raw) {
      const { variantId, ...named } = yield* validated(Lot.RegisterInput, raw);
      yield* authorize("register", "*");
      const companyId = yield* Tenancy.currentCompany;
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          const { tracking } = yield* book.productOf(variantId);
          if (tracking.mode === "none") {
            return yield* violation("not-tracked", "Its stock is not told apart by lot", {
              variantId,
            });
          }
          const there = yield* rowsOf((page) =>
            books.lots.find({ eq: { companyId, variantId, code: named.code } }, page),
          );
          if (Arr.isReadonlyArrayNonEmpty(there)) {
            return yield* new BizError.AlreadyExists({ entity: Lot.ENTITY, key: named.code });
          }
          return yield* book.register(variantId, tracking, named, []);
        }),
        (_book, lot) => Effect.succeed(lot),
      );
    }),
    update: Effect.fn("Lots.update")(function* (id, raw, version) {
      const input = yield* validated(Lot.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const lot = yield* store.load(id, version);
          const next = new Lot.Lot(patched(lot, input));
          return yield* store.save(lot, {
            next,
            events: [happened(LotEvent.Updated, LotEvent.payloadOf(next))],
          });
        }),
      );
    }),
    get: Effect.fn("Lots.get")(function* (id) {
      yield* authorize("read", id);
      return yield* books.lots.get(id);
    }),
    find: Effect.fn("Lots.find")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* books.lots.find(query, request);
    }),
    trace: Effect.fn("Lots.trace")(function* (id, direction) {
      yield* authorize("read", id);
      yield* books.lots.get(id);
      const { lotIds, moves } = yield* follow(direction, [id], []);
      return { lots: yield* books.lots.getMany(lotIds), moves };
    }),
  };
};

/** The {@link Lots} service's layer. */
export const layer: Layer.Layer<Lots, never, Effect.Services<typeof dependencies>> = Layer.effect(
  Lots,
  Effect.map(dependencies, serviceOf),
);
