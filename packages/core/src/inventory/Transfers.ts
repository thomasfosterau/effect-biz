/**
 * The transfer service: has goods go from one warehouse of a company to
 * another, by way of transit.
 *
 * To move goods within a warehouse, or at once, post a move with `Stock`.
 *
 * See {@link Transfers} for an example.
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
import {
  authorizing,
  type Decided,
  type Happened,
  happened,
  refuseIf,
  validated,
} from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import { allocator } from "./internal/allocating.js";
import { type Book, type Line, rowsOf } from "./internal/books.js";
import { filing, placeIn, placeOutside } from "./internal/filing.js";
import { arrivalKeeping } from "./internal/incoming.js";
import { violation } from "./internal/service.js";
import type * as Stock from "./Stock.js";
import * as StockRecord from "./StockRecord.js";
import * as StockTransfer from "./StockTransfer.js";
import * as StockTransferEvent from "./StockTransferEvent.js";
import * as StockTransferRepository from "./StockTransferRepository.js";

const verbs = [
  "read",
  "create",
  "update",
  "confirm",
  "ship",
  "receive",
  "close",
  "cancel",
] as const;

/** What a caller may do with transfers. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockTransfer::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-transfer", Verb> = Authorization.catalogue({
  resource: "stock-transfer",
  entityType: StockTransfer.ENTITY,
  verbs,
});

/** What a command on a transfer gives. */
type Changed<R = never> = Effect.Effect<
  StockTransfer.StockTransfer,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The transfer service's shape. */
export interface Service {
  /** Drafts a transfer between two warehouses of the current company. */
  readonly create: (input: StockTransfer.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft. */
  readonly update: (
    id: StockTransfer.TransferId,
    input: StockTransfer.UpdateInput,
    version?: number,
  ) => Changed;
  /** Sets what there is aside for it; the rest waits for stock, as an order's does. */
  readonly confirm: (id: StockTransfer.TransferId, version?: number) => Changed;
  /** Has all that is set aside for it leave. What was short may go later. */
  readonly ship: (id: StockTransfer.TransferId, version?: number) => Changed;
  /** Takes in what arrived, and writes off what is lost. */
  readonly receive: (
    id: StockTransfer.TransferId,
    input?: StockTransfer.ReceiveInput,
    version?: number,
  ) => Changed;
  /** Gives up what has not gone yet, once nothing is in transit. */
  readonly close: (id: StockTransfer.TransferId, version?: number) => Changed;
  /** Cancels a transfer that nothing has gone of. */
  readonly cancel: (
    id: StockTransfer.TransferId,
    reason?: StockRecord.Text,
    version?: number,
  ) => Changed;
  /** The transfer with this id. */
  readonly get: (
    id: StockTransfer.TransferId,
  ) => Effect.Effect<
    StockTransfer.StockTransfer,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Query.Query<StockTransfer.StockTransfer>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockTransfer.StockTransfer>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Transfers} service.
 *
 * @example
 * ```ts
 * import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
 *
 * console.log(Transfers.actions.action("ship")); // "stock-transfer:ship"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Transfers extends Context.Service<Transfers, Service>()(
  "@effect-biz/inventory/Transfers/Transfers",
) {}

const dependencies = Effect.all(
  {
    filing,
    arriving: arrivalKeeping,
    repository: Effect.service(StockTransferRepository.StockTransferRepository),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

type Transferred = StockTransfer.StockTransfer;

const demandOf = ({ id }: Transferred) => ({ demand: "transfer", documentId: id }) as const;

const sourceOf = ({ id }: Transferred): StockRecord.Source => ({
  kind: StockTransfer.ENTITY,
  id,
});

/** A transfer with some changes, and what happened to it. */
const changed = (
  transfer: Transferred,
  change: Partial<Omit<Transferred, "id" | "companyId" | "audit">>,
  eventOf: (next: Transferred) => Happened,
): Decided<Transferred> => {
  const next = new StockTransfer.StockTransfer({ ...fieldsOf(transfer), ...change });
  return { next, events: [eventOf(next)] };
};

/** Where a transfer is, by what is left of its lines. */
const statusOf = (lines: ReadonlyArray<StockTransfer.TransferLine>): StockTransfer.Status =>
  Arr.every(
    lines,
    (line) =>
      Arr.isReadonlyArrayEmpty(line.inTransit) && BigDecimal.isZero(StockTransfer.openOf(line)),
  )
    ? "received"
    : "in-transit";

/** What arrived and what is lost of one lot of a line. */
interface Arrived {
  readonly line: StockTransfer.TransferLine;
  readonly lotId: StockTransfer.InTransit["lotId"];
  readonly received: BigDecimal.BigDecimal;
  readonly missing: BigDecimal.BigDecimal;
  readonly locationId: Option.Option<StockRecord.Inside["locationId"]>;
}

/** Takes from what is in transit of a line what arrived and what is lost, in the order it went. */
const takeFrom = Effect.fnUntraced(function* (
  transfer: Transferred,
  input: NonNullable<StockTransfer.ReceiveInput["lines"]>[number],
) {
  const { lineId, lotId, received = Decimal.zero, missing = Decimal.zero, locationId } = input;
  const line = yield* Effect.fromOption(
    Arr.findFirst(transfer.lines, (each) => each.id === lineId),
    () => new BizError.NotFound({ entity: "StockTransferLine", id: lineId }),
  );
  const those = Arr.filter(
    line.inTransit,
    (each) => lotId === undefined || Option.contains(each.lotId, lotId),
  );
  const taken = Arr.reduce(
    those,
    { received, missing, parts: Arr.empty<Arrived>() },
    (left, each) => {
      const here = BigDecimal.min(each.quantity, left.received);
      const lost = BigDecimal.min(BigDecimal.subtract(each.quantity, here), left.missing);
      return {
        received: BigDecimal.subtract(left.received, here),
        missing: BigDecimal.subtract(left.missing, lost),
        parts: [
          ...left.parts,
          {
            line,
            lotId: each.lotId,
            received: here,
            missing: lost,
            locationId: Option.fromUndefinedOr(locationId),
          },
        ],
      };
    },
  );
  yield* refuseIf(!BigDecimal.isZero(BigDecimal.sum(taken.received, taken.missing)), () =>
    violation("more-than-in-transit", "That is more than is in transit", { lineId }),
  );
  return taken.parts;
});

/** A line once some of what is in transit of it arrived or is lost. */
const receivedLine = (line: StockTransfer.TransferLine, arrived: ReadonlyArray<Arrived>) => {
  const of = Arr.filter(arrived, (each) => each.line.id === line.id);
  const sum = (field: "received" | "missing", those: ReadonlyArray<Arrived> = of) =>
    BigDecimal.sumAll(Arr.map(those, (each) => each[field]));
  return {
    ...line,
    received: BigDecimal.sum(line.received, sum("received")),
    missing: BigDecimal.sum(line.missing, sum("missing")),
    inTransit: Arr.flatMap(line.inTransit, (each) => {
      const those = Arr.filter(
        of,
        ({ lotId }) => Option.getOrElse(lotId, () => "") === Option.getOrElse(each.lotId, () => ""),
      );
      const quantity = BigDecimal.subtract(
        each.quantity,
        BigDecimal.sum(sum("received", those), sum("missing", those)),
      );
      return BigDecimal.isPositive(quantity) ? [{ ...each, quantity }] : [];
    }),
  };
};

const isSameLot = (left: StockTransfer.InTransit, right: StockTransfer.InTransit) =>
  Option.getOrElse(left.lotId, () => "") === Option.getOrElse(right.lotId, () => "");

/** What is in transit with some more, that of one lot together. */
const withMore = (
  inTransit: ReadonlyArray<StockTransfer.InTransit>,
  more: ReadonlyArray<StockTransfer.InTransit>,
) => {
  const all = [...inTransit, ...more];
  return Arr.map(Arr.dedupeWith(all, isSameLot), (each) => ({
    ...each,
    quantity: BigDecimal.sumAll(
      Arr.map(
        Arr.filter(all, (other) => isSameLot(each, other)),
        ({ quantity }) => quantity,
      ),
    ),
  }));
};

const serviceOf = ({
  filing: { books, of },
  arriving,
  repository,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const { create, change } = of(StockTransfer.ENTITY, StockTransfer.documentType, repository);
  const allocating = allocator(books);

  const linesFor = Effect.fnUntraced(function* (
    book: Book,
    inputs: ReadonlyArray<StockTransfer.LineInput>,
  ) {
    return yield* Effect.forEach(
      inputs,
      Effect.fnUntraced(function* ({ variantId, quantity }) {
        const { amount, unit } = yield* book.inBase(yield* book.productOf(variantId), quantity);
        return {
          id: yield* book.generate(StockRecord.LineId),
          variantId,
          unit,
          quantity: amount,
          shipped: Decimal.zero,
          received: Decimal.zero,
          missing: Decimal.zero,
          inTransit: [],
        } satisfies StockTransfer.TransferLine;
      }),
      { concurrency: 1 },
    );
  });

  /** Says what of a transfer is on its way to the other warehouse. */
  const expect = (book: Book, transfer: Transferred) =>
    arriving.expect(book, {
      supply: "transfer",
      documentId: transfer.id,
      lines: Arr.map(
        Arr.filter(transfer.lines, ({ shipped }) => BigDecimal.isPositive(shipped)),
        ({ id, variantId, shipped, unit }) => ({
          lineId: id,
          variantId,
          warehouseId: transfer.toWarehouseId,
          quantity: new Quantity.Quantity({ amount: shipped, unit }),
          ...(Option.isSome(transfer.expectedOn) && { expectedOn: transfer.expectedOn.value }),
        }),
      ),
    });

  const ship = Effect.fnUntraced(function* (book: Book, transfer: Transferred) {
    const reservations = Arr.filter(
      yield* allocating.ofDocument(book, demandOf(transfer)),
      ({ allocations }) => Arr.isReadonlyArrayNonEmpty(allocations),
    );
    yield* refuseIf(!Arr.isReadonlyArrayNonEmpty(reservations), () =>
      violation("nothing-reserved", "Nothing is set aside for it", { transferId: transfer.id }),
    );
    const { defaults } = yield* book.warehouseOf(transfer.toWarehouseId);
    const went = yield* Effect.forEach(
      reservations,
      Effect.fnUntraced(function* ({ id, lineId, allocations }) {
        return { lineId, picks: yield* allocating.fulfil(book, id, allocations) };
      }),
      { concurrency: 1 },
    );
    const picksOf = (lineId: string) =>
      Arr.flatMap(went, (each) => (each.lineId === lineId ? each.picks : []));
    const leaving = Arr.flatMap(transfer.lines, (line) =>
      Arr.map(picksOf(line.id), ({ locationId, lotId, quantity, reserved }): Line => ({
        variantId: line.variantId,
        quantity: new Quantity.Quantity({ amount: quantity, unit: line.unit }),
        from: placeIn(transfer.fromWarehouseId, locationId),
        to: placeIn(transfer.toWarehouseId, defaults.transit),
        reserved,
        sourceLineId: line.id,
        ...(Option.isSome(lotId) && { lotId: lotId.value }),
      })),
    );
    yield* book.post({ kind: "transfer", source: sourceOf(transfer), lines: leaving });
    const goneOf = (lineId: string) =>
      BigDecimal.sumAll(Arr.map(picksOf(lineId), ({ quantity }) => quantity));
    const decided = changed(
      transfer,
      {
        status: "in-transit",
        lines: Arr.map(transfer.lines, (line) => ({
          ...line,
          shipped: BigDecimal.sum(line.shipped, goneOf(line.id)),
          inTransit: withMore(
            line.inTransit,
            Arr.map(picksOf(line.id), ({ lotId, quantity }) => ({ lotId, quantity })),
          ),
        })),
      },
      (next) =>
        happened(StockTransferEvent.Shipped, {
          ...StockTransferEvent.payloadOf(next),
          lines: Arr.filter(
            Arr.map(next.lines, ({ id, variantId }) => ({
              lineId: id,
              variantId,
              quantity: goneOf(id),
            })),
            ({ quantity }) => BigDecimal.isPositive(quantity),
          ),
        }),
    );
    yield* expect(book, decided.next);
    return decided;
  });

  const receive = Effect.fnUntraced(function* (
    book: Book,
    transfer: Transferred,
    input: StockTransfer.ReceiveInput,
  ) {
    const lines =
      input.lines ??
      Arr.flatMap(transfer.lines, ({ id, inTransit }) =>
        Arr.isReadonlyArrayNonEmpty(inTransit)
          ? [
              {
                lineId: id,
                received: BigDecimal.sumAll(Arr.map(inTransit, (each) => each.quantity)),
              },
            ]
          : [],
      );
    const arrived = Arr.flatten(
      yield* Effect.forEach(lines, (line) => takeFrom(transfer, line), { concurrency: 1 }),
    );
    const { defaults } = yield* book.warehouseOf(transfer.toWarehouseId);
    const from = placeIn(transfer.toWarehouseId, defaults.transit);
    const moving = Arr.flatMap(arrived, ({ line, lotId, received, missing, locationId }) => {
      const what = {
        variantId: line.variantId,
        from,
        sourceLineId: line.id,
        ...(Option.isSome(lotId) && { lotId: lotId.value }),
      };
      const some = (
        amount: BigDecimal.BigDecimal,
        kind: "transfer" | "adjustment",
        to: StockRecord.Place,
      ): ReadonlyArray<Line> =>
        BigDecimal.isPositive(amount)
          ? [{ ...what, kind, to, quantity: new Quantity.Quantity({ amount, unit: line.unit }) }]
          : [];
      return [
        ...some(
          received,
          "transfer",
          placeIn(
            transfer.toWarehouseId,
            Option.getOrElse(locationId, () => defaults.stock),
          ),
        ),
        ...some(missing, "adjustment", placeOutside("adjustment")),
      ];
    });
    const isLost = Arr.some(arrived, ({ missing }) => BigDecimal.isPositive(missing));
    yield* refuseIf(!Arr.isReadonlyArrayNonEmpty(moving), () =>
      violation("nothing-received", "Nothing arrived, and nothing is lost"),
    );
    const { moves } = yield* book.post({
      kind: "transfer",
      source: sourceOf(transfer),
      ...((input.reason !== undefined || isLost) && {
        reason: input.reason ?? "lost-in-transit",
      }),
      lines: moving,
    });
    const expected = yield* rowsOf((page) =>
      arriving.repository.find(
        { eq: { companyId: transfer.companyId, supply: "transfer", documentId: transfer.id } },
        page,
      ),
    );
    yield* arriving.arrive(
      Arr.flatMap(arrived, ({ line, received, missing }) =>
        Option.toArray(
          Option.map(
            Arr.findFirst(expected, ({ lineId }) => lineId === line.id),
            (incoming) => ({ incoming, quantity: BigDecimal.sum(received, missing) }),
          ),
        ),
      ),
    );
    yield* allocating.afterMoves(book, moves);
    const received = Arr.map(transfer.lines, (line) => receivedLine(line, arrived));
    return changed(transfer, { lines: received, status: statusOf(received) }, (next) =>
      happened(StockTransferEvent.Received, {
        ...StockTransferEvent.payloadOf(next),
        lines: Arr.map(arrived, (each) => ({
          lineId: each.line.id,
          variantId: each.line.variantId,
          quantity: each.received,
          missing: each.missing,
        })),
      }),
    );
  });

  return {
    create: Effect.fn("Transfers.create")(function* (raw) {
      const input = yield* validated(StockTransfer.CreateInput, raw);
      yield* authorize("create", "*");
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          const { fromWarehouseId, toWarehouseId } = input;
          yield* refuseIf(fromWarehouseId === toWarehouseId, () =>
            violation("same-warehouse", "It goes from one warehouse to another"),
          );
          yield* book.warehouseOf(fromWarehouseId);
          yield* book.warehouseOf(toWarehouseId);
          const next = new StockTransfer.StockTransfer({
            ...blank,
            id: yield* book.generate(StockTransfer.TransferId),
            fromWarehouseId,
            toWarehouseId,
            status: "draft",
            requestedOn: Option.fromUndefinedOr(input.requestedOn),
            expectedOn: Option.fromUndefinedOr(input.expectedOn),
            lines: yield* linesFor(book, input.lines),
            cancelled: Option.none(),
          });
          return {
            next,
            events: [happened(StockTransferEvent.Created, StockTransferEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fn("Transfers.update")(function* (id, raw, version) {
      const { lines, ...rest } = yield* validated(StockTransfer.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(
        { id, version, command: "update" },
        ["draft"],
        Effect.fnUntraced(function* (book, transfer) {
          return changed(
            transfer,
            { ...rest, ...(lines !== undefined && { lines: yield* linesFor(book, lines) }) },
            (next) => happened(StockTransferEvent.Updated, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    confirm: Effect.fn("Transfers.confirm")(function* (id, version) {
      yield* authorize("confirm", id);
      return yield* change(
        { id, version, command: "confirm" },
        ["draft"],
        Effect.fnUntraced(function* (book, transfer) {
          yield* allocating.request(book, {
            companyId: transfer.companyId,
            ...demandOf(transfer),
            lines: Arr.map(transfer.lines, ({ id: lineId, variantId, quantity, unit }) => ({
              lineId,
              variantId,
              quantity: new Quantity.Quantity({ amount: quantity, unit }),
              warehouseId: transfer.fromWarehouseId,
              ...(Option.isSome(transfer.requestedOn) && {
                requestedOn: transfer.requestedOn.value,
              }),
            })),
          });
          return changed(transfer, { status: "confirmed" }, (next) =>
            happened(StockTransferEvent.Confirmed, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    ship: Effect.fn("Transfers.ship")(function* (id, version) {
      yield* authorize("ship", id);
      return yield* change({ id, version, command: "ship" }, ["confirmed", "in-transit"], ship);
    }),
    receive: Effect.fn("Transfers.receive")(function* (id, raw = {}, version) {
      const input = yield* validated(StockTransfer.ReceiveInput, raw);
      yield* authorize("receive", id);
      return yield* change({ id, version, command: "receive" }, ["in-transit"], (book, transfer) =>
        receive(book, transfer, input),
      );
    }),
    close: Effect.fn("Transfers.close")(function* (id, version) {
      yield* authorize("close", id);
      return yield* change(
        { id, version, command: "close" },
        ["in-transit"],
        Effect.fnUntraced(function* (book, transfer) {
          yield* refuseIf(
            Arr.some(transfer.lines, ({ inTransit }) => Arr.isReadonlyArrayNonEmpty(inTransit)),
            () =>
              violation("in-transit", "Some of it is in transit: receive it, or say it is lost", {
                transferId: id,
              }),
          );
          yield* allocating.release(book, { companyId: transfer.companyId, ...demandOf(transfer) });
          return changed(transfer, { status: "received" }, (next) =>
            happened(StockTransferEvent.Closed, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    cancel: Effect.fn("Transfers.cancel")(function* (id, reason, version) {
      yield* authorize("cancel", id);
      return yield* change(
        { id, version, command: "cancel" },
        ["draft", "confirmed"],
        Effect.fnUntraced(function* (book, transfer) {
          yield* allocating.release(book, { companyId: transfer.companyId, ...demandOf(transfer) });
          const cancelled = Option.some({
            ...(yield* Audit.stamp),
            reason: Option.fromUndefinedOr(reason),
          });
          return changed(transfer, { status: "cancelled", cancelled }, (next) =>
            happened(StockTransferEvent.Cancelled, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    get: Effect.fn("Transfers.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("Transfers.find")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* repository.find(query, request);
    }),
  };
};

/** The {@link Transfers} service's layer. */
export const layer: Layer.Layer<
  Transfers,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Transfers, Effect.map(dependencies, serviceOf));
