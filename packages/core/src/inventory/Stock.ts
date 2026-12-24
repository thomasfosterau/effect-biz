/**
 * The stock service: the ledger of moves, and what they come to.
 *
 * Moves are posted together or not at all, and the levels change with them.
 * What arrives where orders are picked from is set aside at once for those
 * that wait for it. Two callers who take the last of something at the same
 * time never both get it: the second runs again, and finds it gone.
 *
 * See {@link Stock} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as Decimal from "../Decimal.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import { allocator } from "./internal/allocating.js";
import { availabilityReader } from "./internal/availability.js";
import { bookkeeping, rowsOf } from "./internal/books.js";
import { violation } from "./internal/service.js";
import * as StockLevel from "./StockLevel.js";
import type * as StockLevelRepository from "./StockLevelRepository.js";
import * as StockMove from "./StockMove.js";
import type * as StockMoveRepository from "./StockMoveRepository.js";
import * as StockRecord from "./StockRecord.js";

const verbs = ["read", "post", "reverse"] as const;

/** What a caller may do with stock. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockMove::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock", Verb> = Authorization.catalogue({
  resource: "stock",
  entityType: StockMove.ENTITY,
  verbs,
});

/** What a command that changes stock fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** What a read of stock fails with. */
export type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** The stock service's shape. */
export interface Service {
  /**
   * Posts moves. A lot or serial number is needed of what is told apart by
   * one, and refused of what is not. More than is there, or than is not set
   * aside, is refused unless the company allows it.
   */
  readonly post: (
    input: StockMove.PostInput,
  ) => Effect.Effect<StockMove.Posting, ChangeError, Parties.CallContext>;
  /**
   * Takes back all the moves of a posting, once, by moves the other way. What
   * had left comes back at what it was worth. What a receipt, a shipment or
   * another document of this module posted is taken back there.
   */
  readonly reverse: (
    input: StockMove.ReverseInput,
  ) => Effect.Effect<StockMove.Posting, ChangeError, Parties.CallContext>;
  /** One page of the tenant's moves that match: the history of a variant, a lot or a location. */
  readonly moves: (
    query: StockMoveRepository.StockMoveQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockMove.StockMove>, FindError, Parties.CallContext>;
  /** One page of the tenant's levels that match: what is in a location, or where something is. */
  readonly levels: (
    query: StockLevelRepository.StockLevelQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockLevel.StockLevel>, FindError, Parties.CallContext>;
  /** What each warehouse has of some variants, where it has, expects or owes any. */
  readonly availability: (
    input: StockLevel.AvailabilityInput,
  ) => Effect.Effect<ReadonlyArray<StockLevel.Availability>, FindError, Parties.CallContext>;
  /** What there was of some variants at a moment, by adding up the ledger. */
  readonly asOf: (
    input: StockLevel.AsOfInput,
  ) => Effect.Effect<ReadonlyArray<StockLevel.Held>, FindError, Parties.CallContext>;
}

/**
 * The {@link Stock} service.
 *
 * @example
 * ```ts
 * import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
 *
 * console.log(Stock.actions.action("post")); // "stock:post"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Stock extends Context.Service<Stock, Service>()("@effect-biz/inventory/Stock/Stock") {}

const dependencies = Effect.all(
  {
    books: bookkeeping,
    availability: availabilityReader,
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

/** What moves say of the places in a warehouse: more where they go, less where they were. */
const heldBy = (move: StockMove.StockMove): ReadonlyArray<StockLevel.Held> => {
  const { variantId, lotId, quantity } = move;
  const at = (place: StockRecord.Place, onHand: BigDecimal.BigDecimal) =>
    StockRecord.isLocation(place)
      ? [
          {
            variantId,
            lotId,
            warehouseId: place.warehouseId,
            locationId: place.locationId,
            onHand,
          },
        ]
      : [];
  return [...at(move.to, quantity.amount), ...at(move.from, BigDecimal.negate(quantity.amount))];
};

const keyOfHeld = ({ variantId, locationId, lotId }: StockLevel.Held) =>
  [variantId, locationId, Option.getOrElse(lotId, () => "")].join("/");

/** Adds up what moves come to in each place, leaving out where that is nothing. */
const addUp = (moves: ReadonlyArray<StockMove.StockMove>): ReadonlyArray<StockLevel.Held> =>
  Arr.filter(
    Arr.fromIterable(
      HashMap.values(
        Arr.reduce(
          Arr.flatMap(moves, heldBy),
          HashMap.empty<string, StockLevel.Held>(),
          (all, held) =>
            HashMap.modifyAt(all, keyOfHeld(held), (before) =>
              Option.some({
                ...held,
                onHand: BigDecimal.sum(
                  held.onHand,
                  Option.match(before, {
                    onNone: () => Decimal.zero,
                    onSome: ({ onHand }) => onHand,
                  }),
                ),
              }),
            ),
        ),
      ),
    ),
    ({ onHand }) => !BigDecimal.isZero(onHand),
  );

const serviceOf = ({
  books,
  availability,
  unitOfWork,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const { afterMoves } = allocator(books);

  /** What a move that is taken back was worth, for one of it, when it left. */
  const costsOf = Effect.fnUntraced(function* (moves: ReadonlyArray<StockMove.StockMove>) {
    const entries = yield* rowsOf((page) =>
      books.entries.find({ eq: { kind: "out" }, moveIds: Arr.map(moves, ({ id }) => id) }, page),
    );
    return HashMap.fromIterable(
      Arr.flatMap(entries, ({ moveId, unitCost }) =>
        Option.toArray(Option.map(moveId, (id) => [id, unitCost.amount] as const)),
      ),
    );
  });

  return {
    post: Effect.fn("Stock.post")(function* (raw) {
      const { companyId, ...input } = yield* validated(StockMove.PostInput, raw);
      yield* authorize("post", "*");
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          const posting = yield* book.post(input);
          yield* afterMoves(book, posting.moves);
          return posting;
        }),
        (_book, posting) => Effect.succeed(posting),
      );
    }),
    reverse: Effect.fn("Stock.reverse")(function* (raw) {
      const { postingId, reason } = yield* validated(StockMove.ReverseInput, raw);
      yield* authorize("reverse", "*");
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const moves = yield* rowsOf((page) =>
            books.moves.find({ eq: { postingId }, sort: [{ field: "id" }] }, page),
          );
          if (!Arr.isReadonlyArrayNonEmpty(moves)) {
            return yield* violation("unknown-posting", "There is no such posting", { postingId });
          }
          const { companyId, kind, source } = Arr.headNonEmpty(moves);
          if (Option.exists(source, (each) => Arr.contains(StockMove.documents, each.kind))) {
            return yield* violation(
              "posted-by-document",
              "A document posted it: put it right with another, such as an adjustment",
              { postingId },
            );
          }
          const { items: before } = yield* books.moves
            .find({ reversesIds: Arr.map(moves, ({ id }) => id) }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Arr.isReadonlyArrayNonEmpty(before)) {
            return yield* violation("already-reversed", "It was taken back already", { postingId });
          }
          const costs = yield* costsOf(moves);
          return yield* Effect.gen(function* () {
            const book = yield* books.open(companyId);
            const posting = yield* book.post({
              kind,
              ...(Option.isSome(source) && { source: source.value }),
              ...(reason !== undefined && { reason }),
              lines: Arr.map(Arr.reverse(moves), (move) => {
                const cost = HashMap.get(costs, move.id);
                return {
                  kind: move.kind,
                  variantId: move.variantId,
                  quantity: move.quantity,
                  from: move.to,
                  to: move.from,
                  reversesId: move.id,
                  ...(Option.isSome(move.lotId) && { lotId: move.lotId.value }),
                  ...(Option.isSome(cost) && { baseCost: cost.value }),
                };
              }),
            });
            yield* afterMoves(book, posting.moves);
            yield* book.commit();
            return posting;
          }).pipe(Tenancy.withCompany(companyId));
        }),
      );
    }),
    moves: Effect.fn("Stock.moves")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* books.moves.find(query, request);
    }),
    levels: Effect.fn("Stock.levels")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* books.levels.find(query, request);
    }),
    availability: Effect.fn("Stock.availability")(function* (raw) {
      const input = yield* validated(StockLevel.AvailabilityInput, raw);
      yield* authorize("read", "*");
      return yield* availability(input);
    }),
    asOf: Effect.fn("Stock.asOf")(function* (raw) {
      const input = yield* validated(StockLevel.AsOfInput, raw);
      yield* authorize("read", "*");
      const at = input.at ?? (yield* DateTime.now);
      const moves = yield* rowsOf((page) =>
        books.moves.find(
          {
            eq: { companyId: input.companyId },
            in: { variantId: input.variantIds },
            range: { postedAt: { lte: at } },
          },
          page,
        ),
      );
      return addUp(moves);
    }),
  };
};

/** The {@link Stock} service's layer. */
export const layer: Layer.Layer<Stock, never, Effect.Services<typeof dependencies>> = Layer.effect(
  Stock,
  Effect.map(dependencies, serviceOf),
);
