/**
 * The adjustment service: makes what a warehouse has what somebody found.
 *
 * An adjustment takes stock that was set aside too: whoever was served last
 * waits for more.
 *
 * See {@link Adjustments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, happened, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import { approving } from "../workflow/internal/asking.js";
import type { Book } from "./internal/books.js";
import { correcting } from "./internal/correcting.js";
import { placeIn } from "./internal/filing.js";
import type * as Stock from "./Stock.js";
import * as StockAdjustment from "./StockAdjustment.js";
import * as StockAdjustmentEvent from "./StockAdjustmentEvent.js";
import * as StockRecord from "./StockRecord.js";

const verbs = ["read", "create", "update", "submit", "cancel"] as const;

/** What a caller may do with adjustments. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockAdjustment::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-adjustment", Verb> = Authorization.catalogue({
  resource: "stock-adjustment",
  entityType: StockAdjustment.ENTITY,
  verbs,
});

/** What a command on an adjustment gives. */
type Changed<R = never> = Effect.Effect<
  StockAdjustment.StockAdjustment,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The adjustment service's shape. */
export interface Service {
  /** Drafts an adjustment of the current company's stock. */
  readonly create: (input: StockAdjustment.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft, or makes one that was rejected a draft again. */
  readonly update: (
    id: StockAdjustment.AdjustmentId,
    input: StockAdjustment.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Posts it, or asks for approval when it is worth more than the company's
   * settings say, or the least its approval policy does.
   */
  readonly submit: (
    id: StockAdjustment.AdjustmentId,
    comment?: string,
    version?: number,
  ) => Changed;
  /** Cancels an adjustment that is not posted, and takes back its request for approval. */
  readonly cancel: (id: StockAdjustment.AdjustmentId, version?: number) => Changed;
  /** The adjustment with this id. */
  readonly get: (
    id: StockAdjustment.AdjustmentId,
  ) => Effect.Effect<
    StockAdjustment.StockAdjustment,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Query.Query<StockAdjustment.StockAdjustment>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<StockAdjustment.StockAdjustment>,
    Stock.FindError,
    Parties.CallContext
  >;
}

/**
 * The {@link Adjustments} service.
 *
 * @example
 * ```ts
 * import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
 *
 * console.log(Adjustments.actions.action("submit")); // "stock-adjustment:submit"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Adjustments extends Context.Service<Adjustments, Service>()(
  "@effect-biz/inventory/Adjustments/Adjustments",
) {}

const dependencies = Effect.all(
  { correcting, approving, authorizer: Effect.service(Auth.Authorizer.Authorizer) },
  { concurrency: 1 },
);

const serviceOf = ({
  correcting: {
    adjustments: repository,
    adjusting: { create, change },
    valueOfAdjustment,
    isAbove,
    postAdjustment,
  },
  approving: { ask, withdraw },
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  const linesFor = Effect.fnUntraced(function* (
    book: Book,
    warehouseId: StockRecord.Inside["warehouseId"],
    inputs: ReadonlyArray<StockAdjustment.LineInput>,
  ) {
    yield* book.productsFor(Arr.map(inputs, ({ variantId }) => variantId));
    return yield* Effect.forEach(
      inputs,
      Effect.fnUntraced(function* ({ lot, unitCost, ...line }) {
        yield* book.checkPlace(placeIn(warehouseId, line.locationId), false);
        return {
          ...line,
          id: yield* book.generate(StockRecord.LineId),
          lot: Option.fromUndefinedOr(lot),
          unitCost: Option.fromUndefinedOr(unitCost),
        } satisfies StockAdjustment.AdjustmentLine;
      }),
      { concurrency: 1 },
    );
  });

  return {
    create: Effect.fn("Adjustments.create")(function* (raw) {
      const { lines, notes, ...input } = yield* validated(StockAdjustment.CreateInput, raw);
      yield* authorize("create", "*");
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          yield* book.warehouseOf(input.warehouseId);
          const next = new StockAdjustment.StockAdjustment({
            ...blank,
            ...input,
            id: yield* book.generate(StockAdjustment.AdjustmentId),
            status: "draft",
            notes: Option.fromUndefinedOr(notes),
            lines: yield* linesFor(book, input.warehouseId, lines),
            value: Option.none(),
            submission: Option.none(),
            postingId: Option.none(),
          });
          return {
            next,
            events: [happened(StockAdjustmentEvent.Created, StockAdjustmentEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fn("Adjustments.update")(function* (id, raw, version) {
      const { lines, ...rest } = yield* validated(StockAdjustment.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(
        { id, version, command: "update" },
        ["draft", "rejected"],
        Effect.fnUntraced(function* (book, adjustment) {
          const next = new StockAdjustment.StockAdjustment({
            ...fieldsOf(adjustment),
            ...rest,
            status: "draft",
            ...(lines !== undefined && {
              lines: yield* linesFor(book, adjustment.warehouseId, lines),
            }),
          });
          return {
            next,
            events: [happened(StockAdjustmentEvent.Updated, StockAdjustmentEvent.payloadOf(next))],
          };
        }),
      );
    }),
    submit: Effect.fn("Adjustments.submit")(function* (id, comment, version) {
      yield* authorize("submit", id);
      return yield* change(
        { id, version, command: "submit" },
        ["draft"],
        Effect.fnUntraced(function* (book, adjustment) {
          const value = yield* valueOfAdjustment(book, adjustment);
          const valued = new StockAdjustment.StockAdjustment({
            ...fieldsOf(adjustment),
            value: Option.some(value),
          });
          const submission = isAbove(book, value)
            ? yield* ask(StockAdjustment.ENTITY, id, { amount: value }, comment)
            : Option.none();
          if (Option.isNone(submission)) return yield* postAdjustment(book, valued);
          const next = new StockAdjustment.StockAdjustment({
            ...fieldsOf(valued),
            status: "submitted",
            submission,
          });
          return {
            next,
            events: [
              happened(StockAdjustmentEvent.Submitted, StockAdjustmentEvent.payloadOf(next)),
            ],
          };
        }),
        { isForced: true },
      );
    }),
    cancel: Effect.fn("Adjustments.cancel")(function* (id, version) {
      yield* authorize("cancel", id);
      return yield* change(
        { id, version, command: "cancel" },
        ["draft", "submitted", "rejected"],
        Effect.fnUntraced(function* (_book, adjustment) {
          yield* withdraw(adjustment.submission);
          const next = new StockAdjustment.StockAdjustment({
            ...fieldsOf(adjustment),
            status: "cancelled",
            submission: Option.none(),
          });
          return {
            next,
            events: [
              happened(StockAdjustmentEvent.Cancelled, StockAdjustmentEvent.payloadOf(next)),
            ],
          };
        }),
      );
    }),
    get: Effect.fn("Adjustments.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("Adjustments.find")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* repository.find(query, request);
    }),
  };
};

/** The {@link Adjustments} service's layer. */
export const layer: Layer.Layer<
  Adjustments,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Adjustments, Effect.map(dependencies, serviceOf));
