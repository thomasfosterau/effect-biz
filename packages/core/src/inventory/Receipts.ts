/**
 * The receipt service: takes goods in, inspects what was held, and puts away
 * what came to a dock.
 *
 * What is posted is set aside at once for those that wait for it, and what
 * was expected of the document it came from is expected no more.
 *
 * See {@link Receipts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Decimal from "../Decimal.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, happened, refuseIf, validated } from "../internal/service.js";
import * as Money from "../Money.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Quantity from "../Quantity.js";
import type * as Tenancy from "../Tenancy.js";
import * as IncomingStock from "./IncomingStock.js";
import { allocator } from "./internal/allocating.js";
import { type Book, type Line, rowsOf } from "./internal/books.js";
import * as Costing from "./internal/costing.js";
import { filing, placeIn, placeOutside } from "./internal/filing.js";
import { arrivalKeeping } from "./internal/incoming.js";
import { violation } from "./internal/service.js";
import type * as Location from "./Location.js";
import type * as Stock from "./Stock.js";
import type * as StockMove from "./StockMove.js";
import * as StockReceipt from "./StockReceipt.js";
import * as StockReceiptEvent from "./StockReceiptEvent.js";
import * as StockReceiptRepository from "./StockReceiptRepository.js";
import * as StockRecord from "./StockRecord.js";

const verbs = ["read", "create", "update", "post", "inspect", "put-away", "cancel"] as const;

/** What a caller may do with receipts. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockReceipt::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-receipt", Verb> = Authorization.catalogue({
  resource: "stock-receipt",
  entityType: StockReceipt.ENTITY,
  verbs,
});

/** What a command on a receipt gives. */
type Changed<R = never> = Effect.Effect<
  StockReceipt.StockReceipt,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The receipt service's shape. */
export interface Service {
  /** Drafts a receipt for the current company: of what it says, or of all a document is still to bring. */
  readonly create: (input: StockReceipt.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft. */
  readonly update: (
    id: StockReceipt.ReceiptId,
    input: StockReceipt.UpdateInput,
    version?: number,
  ) => Changed;
  /** Takes the goods in. More than was ordered is taken all the same. */
  readonly post: (id: StockReceipt.ReceiptId, version?: number) => Changed;
  /** Says what came of an inspection: the good ones go to stock, the others to scrap. */
  readonly inspect: (
    id: StockReceipt.ReceiptId,
    input: StockReceipt.InspectInput,
    version?: number,
  ) => Changed;
  /** Moves goods from where they were received to where they are kept. */
  readonly putAway: (
    id: StockReceipt.ReceiptId,
    input: StockReceipt.PutAwayInput,
    version?: number,
  ) => Changed;
  /** Cancels a draft. */
  readonly cancel: (
    id: StockReceipt.ReceiptId,
    reason?: StockRecord.Text,
    version?: number,
  ) => Changed;
  /** The receipt with this id. */
  readonly get: (
    id: StockReceipt.ReceiptId,
  ) => Effect.Effect<
    StockReceipt.StockReceipt,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: StockReceiptRepository.StockReceiptQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockReceipt.StockReceipt>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Receipts} service.
 *
 * @example
 * ```ts
 * import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
 *
 * console.log(Receipts.actions.action("post")); // "stock-receipt:post"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Receipts extends Context.Service<Receipts, Service>()(
  "@effect-biz/inventory/Receipts/Receipts",
) {}

const dependencies = Effect.all(
  {
    filing,
    arriving: arrivalKeeping,
    repository: Effect.service(StockReceiptRepository.StockReceiptRepository),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const nothingInspected: StockReceipt.Inspected = {
  accepted: Decimal.zero,
  rejected: Decimal.zero,
};

const lineOf = ({ lines }: StockReceipt.StockReceipt, id: StockRecord.LineId) =>
  Effect.fromOption(
    Arr.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "StockReceiptLine", id }),
  );

/** Where goods come from, and why they move, by the document they are of. */
const comingFrom = ({ origin }: StockReceipt.StockReceipt) =>
  Option.exists(origin, ({ kind }) => kind === "sales-return")
    ? { type: "return" as const, from: placeOutside("customer") }
    : Option.exists(origin, ({ kind }) => kind === "work-order")
      ? { type: "production-output" as const, from: placeOutside("production") }
      : { type: "receipt" as const, from: placeOutside("supplier") };

/** Where a line's goods are put, unless it says. */
const placeOf = Effect.fnUntraced(function* (
  book: Book,
  warehouseId: Location.WarehouseId,
  { outcome, locationId }: Pick<StockReceipt.ReceiptLine, "outcome" | "locationId">,
) {
  const { defaults } = yield* book.warehouseOf(warehouseId);
  return placeIn(
    warehouseId,
    Option.getOrElse(locationId, () => (outcome === "held" ? defaults.quality : defaults.stock)),
  );
});

const sourceOf = ({ id }: StockReceipt.StockReceipt): StockRecord.Source => ({
  kind: StockReceipt.ENTITY,
  id,
});

const foundOf = (
  { id, sourceLineId, variantId, quantity, outcome, reason }: StockReceipt.ReceiptLine,
  change: Partial<StockReceiptEvent.Found> = {},
): StockReceiptEvent.Found => ({
  lineId: id,
  sourceLineId,
  variantId,
  quantity,
  outcome,
  reason,
  ...change,
});

const serviceOf = ({
  filing: { books, of },
  arriving,
  repository,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const { create, change } = of(StockReceipt.ENTITY, StockReceipt.documentType, repository);
  const { afterMoves } = allocator(books);

  const linesFor = Effect.fnUntraced(function* (
    book: Book,
    inputs: ReadonlyArray<StockReceipt.LineInput>,
  ) {
    yield* book.productsFor(Arr.map(inputs, ({ variantId }) => variantId));
    return yield* Effect.forEach(
      inputs,
      Effect.fnUntraced(function* (line) {
        return {
          id: yield* book.generate(StockRecord.LineId),
          sourceLineId: Option.fromUndefinedOr(line.sourceLineId),
          variantId: line.variantId,
          quantity: line.quantity,
          lot: Option.fromUndefinedOr(line.lot),
          outcome: line.outcome ?? "accepted",
          reason: Option.fromUndefinedOr(line.reason),
          locationId: Option.fromUndefinedOr(line.locationId),
          unitCost: Option.fromUndefinedOr(line.unitCost),
          inspected: nothingInspected,
        } satisfies StockReceipt.ReceiptLine;
      }),
      { concurrency: 1 },
    );
  });

  /** What a document is still to bring, which may be nothing that anybody said. */
  const expectedOf = (book: Book, origin: Option.Option<StockReceipt.Origin>) =>
    Option.match(
      Option.filter(origin, ({ kind }) => kind !== "sales-return"),
      {
        onNone: () => Effect.succeed([]),
        onSome: ({ id }) =>
          rowsOf((page) =>
            arriving.repository.find({ eq: { companyId: book.company.id, documentId: id } }, page),
          ),
      },
    );

  /** What a line cost by the document it is of, for one of the unit it was counted in. */
  const costFrom = Effect.fnUntraced(function* (
    book: Book,
    line: StockReceipt.ReceiptLine,
    incoming: Option.Option<IncomingStock.IncomingStock>,
  ) {
    const unitCost = Option.flatMap(incoming, (each) => each.unitCost);
    if (Option.isSome(line.unitCost) || Option.isNone(unitCost)) return line.unitCost;
    const { amount } = yield* book.inBase(yield* book.productOf(line.variantId), line.quantity);
    return Option.map(
      Decimal.divide(
        BigDecimal.multiply(unitCost.value.amount, amount),
        line.quantity.amount,
        Costing.unitCostRounding,
      ),
      (each) => Money.make(each, unitCost.value.currency),
    );
  });

  const post = Effect.fnUntraced(function* (book: Book, receipt: StockReceipt.StockReceipt) {
    const expected = yield* expectedOf(book, receipt.origin);
    const { type, from } = comingFrom(receipt);
    const comings = yield* Effect.forEach(
      receipt.lines,
      Effect.fnUntraced(function* (line) {
        const incoming = Option.flatMap(line.sourceLineId, (lineId) =>
          Arr.findFirst(expected, (each) => each.lineId === lineId),
        );
        return { line, incoming, unitCost: yield* costFrom(book, line, incoming) };
      }),
      { concurrency: 1 },
    );
    const isIn = ({ line: { outcome } }: (typeof comings)[number]) => outcome !== "rejected";
    const taken = Arr.filter(comings, isIn);
    const moving = yield* Effect.forEach(
      taken,
      Effect.fnUntraced(function* ({ line, unitCost }) {
        return {
          variantId: line.variantId,
          quantity: line.quantity,
          from,
          to: yield* placeOf(book, receipt.warehouseId, line),
          sourceLineId: line.id,
          ...(Option.isSome(line.lot) && { lot: line.lot.value }),
          ...(Option.isSome(unitCost) && { unitCost: unitCost.value }),
        } satisfies Line;
      }),
      { concurrency: 1 },
    );
    const posting = yield* Arr.isReadonlyArrayNonEmpty(moving)
      ? Effect.asSome(book.post({ type, source: sourceOf(receipt), lines: moving }))
      : Effect.succeedNone;
    const awaited = Arr.flatMap(taken, ({ line, incoming }) =>
      Option.toArray(Option.map(incoming, (each) => ({ line, incoming: each }))),
    );
    const arrived = yield* Effect.forEach(
      awaited,
      Effect.fnUntraced(function* ({ line, incoming }) {
        const product = yield* book.productOf(line.variantId);
        const { amount } = yield* book.inBase(product, line.quantity);
        return { incoming, quantity: amount };
      }),
      { concurrency: 1 },
    );
    yield* arriving.arrive(arrived);
    const moves = Option.match(posting, { onNone: () => [], onSome: (each) => each.moves });
    yield* afterMoves(book, moves);
    const next = new StockReceipt.StockReceipt({
      ...fieldsOf(receipt),
      status: "posted",
      postingId: Option.map(posting, ({ id }) => id),
      posted: Option.some({ ...(yield* Audit.stamp), reason: Option.none() }),
    });
    return {
      next,
      events: [
        happened(StockReceiptEvent.Posted, {
          ...StockReceiptEvent.payloadOf(next),
          lines: Arr.map(next.lines, (line) => foundOf(line)),
        }),
      ],
    };
  });

  /** Moves goods within the warehouse, and shares out what may now be picked. */
  const relocate = Effect.fnUntraced(function* (
    book: Book,
    receipt: StockReceipt.StockReceipt,
    type: StockMove.Type,
    lines: ReadonlyArray<Line>,
  ) {
    if (!Arr.isReadonlyArrayNonEmpty(lines)) return;
    const { moves } = yield* book.post({ type, source: sourceOf(receipt), lines });
    yield* afterMoves(book, moves);
  });

  const inspectLine = Effect.fnUntraced(function* (
    book: Book,
    receipt: StockReceipt.StockReceipt,
    input: StockReceipt.InspectInput["lines"][number],
  ) {
    const { accepted = Decimal.zero, rejected = Decimal.zero, lineId } = input;
    const line = yield* lineOf(receipt, lineId);
    const inspected = {
      accepted: BigDecimal.sum(line.inspected.accepted, accepted),
      rejected: BigDecimal.sum(line.inspected.rejected, rejected),
    };
    yield* refuseIf(line.outcome !== "held", () =>
      violation("not-held", "It was not held for inspection", { lineId }),
    );
    yield* refuseIf(
      BigDecimal.isGreaterThan(
        BigDecimal.sum(inspected.accepted, inspected.rejected),
        line.quantity.amount,
      ),
      () => violation("more-than-held", "That is more than was held", { lineId }),
    );
    const { defaults } = yield* book.warehouseOf(receipt.warehouseId);
    const from = yield* placeOf(book, receipt.warehouseId, line);
    const unit = { unit: line.quantity.unit };
    const parts = Arr.filter(
      [
        { amount: accepted, to: input.locationId ?? defaults.stock, outcome: "accepted" as const },
        { amount: rejected, to: defaults.scrap, outcome: "rejected" as const },
      ],
      ({ amount }) => BigDecimal.isPositive(amount),
    );
    return {
      line: { ...line, inspected },
      moving: Arr.map(parts, ({ amount, to, outcome }): Line => ({
        type: outcome === "rejected" ? "scrap" : "transfer",
        variantId: line.variantId,
        quantity: new Quantity.Quantity({ amount, ...unit }),
        from,
        to: placeIn(receipt.warehouseId, to),
        sourceLineId: line.id,
        ...(Option.isSome(line.lot) && { lot: line.lot.value }),
      })),
      found: Arr.map(parts, ({ amount, outcome }) =>
        foundOf(line, {
          quantity: new Quantity.Quantity({ amount, ...unit }),
          outcome,
          reason: Option.fromUndefinedOr(input.reason),
        }),
      ),
    };
  });

  return {
    create: Effect.fn("Receipts.create")(function* (raw) {
      const input = yield* validated(StockReceipt.CreateInput, raw);
      yield* authorize("create", "*");
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          yield* book.warehouseOf(input.warehouseId);
          const origin = Option.fromUndefinedOr(input.origin);
          const lines =
            input.lines ??
            Arr.flatMap(
              yield* expectedOf(book, origin),
              (each): ReadonlyArray<StockReceipt.LineInput> => {
                const amount = IncomingStock.openOf(each);
                return each.warehouseId === input.warehouseId && BigDecimal.isPositive(amount)
                  ? [
                      {
                        sourceLineId: each.lineId,
                        variantId: each.variantId,
                        quantity: new Quantity.Quantity({ amount, unit: each.unit }),
                      },
                    ]
                  : [];
              },
            );
          yield* refuseIf(!Arr.isReadonlyArrayNonEmpty(lines), () =>
            violation("nothing-expected", "Nothing is expected here of that document"),
          );
          const next = new StockReceipt.StockReceipt({
            ...blank,
            id: yield* book.generate(StockReceipt.ReceiptId),
            warehouseId: input.warehouseId,
            status: "draft",
            origin,
            reference: Option.fromUndefinedOr(input.reference),
            lines: yield* linesFor(book, lines),
            postingId: Option.none(),
            posted: Option.none(),
            cancelled: Option.none(),
          });
          return {
            next,
            events: [happened(StockReceiptEvent.Created, StockReceiptEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fn("Receipts.update")(function* (id, raw, version) {
      const { lines, reference } = yield* validated(StockReceipt.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(
        { id, version, command: "update" },
        ["draft"],
        Effect.fnUntraced(function* (book, receipt) {
          const next = new StockReceipt.StockReceipt({
            ...fieldsOf(receipt),
            ...(reference !== undefined && { reference }),
            ...(lines !== undefined && { lines: yield* linesFor(book, lines) }),
          });
          return {
            next,
            events: [happened(StockReceiptEvent.Updated, StockReceiptEvent.payloadOf(next))],
          };
        }),
      );
    }),
    post: Effect.fn("Receipts.post")(function* (id, version) {
      yield* authorize("post", id);
      return yield* change({ id, version, command: "post" }, ["draft"], post);
    }),
    inspect: Effect.fn("Receipts.inspect")(function* (id, raw, version) {
      const input = yield* validated(StockReceipt.InspectInput, raw);
      yield* authorize("inspect", id);
      yield* refuseIf(
        Arr.dedupe(Arr.map(input.lines, ({ lineId }) => lineId)).length < input.lines.length,
        () => violation("same-line", "Name each line once"),
      );
      return yield* change(
        { id, version, command: "inspect" },
        ["posted"],
        Effect.fnUntraced(function* (book, receipt) {
          const done = yield* Effect.forEach(
            input.lines,
            (line) => inspectLine(book, receipt, line),
            { concurrency: 1 },
          );
          yield* relocate(
            book,
            receipt,
            "transfer",
            Arr.flatMap(done, ({ moving }) => moving),
          );
          const next = new StockReceipt.StockReceipt({
            ...fieldsOf(receipt),
            lines: Arr.map(receipt.lines, (line) =>
              Option.getOrElse(
                Arr.findFirst(
                  Arr.map(done, (each) => each.line),
                  (each) => each.id === line.id,
                ),
                () => line,
              ),
            ),
          });
          return {
            next,
            events: [
              happened(StockReceiptEvent.Inspected, {
                ...StockReceiptEvent.payloadOf(next),
                lines: Arr.flatMap(done, ({ found }) => found),
              }),
            ],
          };
        }),
      );
    }),
    putAway: Effect.fn("Receipts.putAway")(function* (id, raw, version) {
      const input = yield* validated(StockReceipt.PutAwayInput, raw);
      yield* authorize("put-away", id);
      return yield* change(
        { id, version, command: "put-away" },
        ["posted"],
        Effect.fnUntraced(function* (book, receipt) {
          const { warehouseId } = receipt;
          const { defaults } = yield* book.warehouseOf(warehouseId);
          const lines = yield* Effect.forEach(
            input.lines,
            Effect.fnUntraced(function* ({ lineId, locationId, quantity }) {
              const line = yield* lineOf(receipt, lineId);
              yield* refuseIf(line.outcome !== "accepted", () =>
                violation("not-accepted", "Only goods that were accepted are put away", { lineId }),
              );
              return {
                variantId: line.variantId,
                quantity: quantity ?? line.quantity,
                from: yield* placeOf(book, warehouseId, line),
                to: placeIn(warehouseId, locationId ?? defaults.stock),
                sourceLineId: line.id,
                ...(Option.isSome(line.lot) && { lot: line.lot.value }),
              } satisfies Line;
            }),
            { concurrency: 1 },
          );
          yield* relocate(book, receipt, "transfer", lines);
          return { next: receipt, events: [] };
        }),
      );
    }),
    cancel: Effect.fn("Receipts.cancel")(function* (id, reason, version) {
      yield* authorize("cancel", id);
      return yield* change(
        { id, version, command: "cancel" },
        ["draft"],
        Effect.fnUntraced(function* (_book, receipt) {
          const next = new StockReceipt.StockReceipt({
            ...fieldsOf(receipt),
            status: "cancelled",
            cancelled: Option.some({
              ...(yield* Audit.stamp),
              reason: Option.fromUndefinedOr(reason),
            }),
          });
          return {
            next,
            events: [happened(StockReceiptEvent.Cancelled, StockReceiptEvent.payloadOf(next))],
          };
        }),
      );
    }),
    get: Effect.fn("Receipts.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("Receipts.find")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* repository.find(query, request);
    }),
  };
};

/** The {@link Receipts} service's layer. */
export const layer: Layer.Layer<
  Receipts,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Receipts, Effect.map(dependencies, serviceOf));
