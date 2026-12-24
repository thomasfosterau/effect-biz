/**
 * The shipment service: picks what is set aside for sales orders, packs it,
 * and sends it.
 *
 * Until it leaves, stock stays where it is and promised to its order. What
 * was not picked stays promised to it too, for the next shipment.
 *
 * See {@link Shipments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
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
import type * as PartySnapshot from "../party/PartySnapshot.js";
import * as Quantity from "../Quantity.js";
import type * as Tenancy from "../Tenancy.js";
import { productsOf } from "../catalogue/internal/reads.js";
import * as Carriers from "./Carriers.js";
import { allocator } from "./internal/allocating.js";
import { type Book, type Line, rowsOf } from "./internal/books.js";
import { filing, placeIn, placeOutside } from "./internal/filing.js";
import * as Picking from "./internal/picking.js";
import { violation } from "./internal/service.js";
import * as Reservation from "./Reservation.js";
import * as Shipment from "./Shipment.js";
import * as ShipmentEvent from "./ShipmentEvent.js";
import * as ShipmentRepository from "./ShipmentRepository.js";
import * as ShippingAddresses from "./ShippingAddresses.js";
import type * as Stock from "./Stock.js";
import * as StockRecord from "./StockRecord.js";

const verbs = [
  "read",
  "create",
  "update",
  "pick",
  "pack",
  "book",
  "ship",
  "deliver",
  "cancel",
] as const;

/** What a caller may do with shipments. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Shipment::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"shipment", Verb> = Authorization.catalogue({
  resource: "shipment",
  entityType: Shipment.ENTITY,
  verbs,
});

/** What a command on a shipment gives. */
type Changed<R = never> = Effect.Effect<
  Shipment.Shipment,
  Stock.ChangeError,
  Parties.CallContext | R
>;

type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** The shipment service's shape. */
export interface Service {
  /**
   * Drafts a shipment for the current company of what is set aside in a
   * warehouse for some sales orders, and in no other shipment. An order that
   * is to go out all at once is refused until all of it is set aside.
   */
  readonly create: (input: Shipment.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes where it goes, or when. */
  readonly update: (
    id: Shipment.ShipmentId,
    input: Shipment.UpdateInput,
    version?: number,
  ) => Changed;
  /** Gives it to pickers. */
  readonly start: (id: Shipment.ShipmentId, version?: number) => Changed;
  /**
   * What to pick for some shipments, in the order of the locations' codes:
   * give several for a wave.
   */
  readonly pickList: (
    ids: ReadonlyArray<Shipment.ShipmentId>,
  ) => Effect.Effect<
    Shipment.PickList,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Says what was picked. Each says all that was taken of a lot from a
   * location, in place of what was said of it before.
   */
  readonly pick: (id: Shipment.ShipmentId, input?: Shipment.PickInput, version?: number) => Changed;
  /** Closes the packages. What was not picked is no part of the shipment any more. */
  readonly pack: (id: Shipment.ShipmentId, input?: Shipment.PackInput, version?: number) => Changed;
  /** What carriers would ask for it. */
  readonly quote: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<
    ReadonlyArray<Carriers.Quote>,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Books a carrier for what is packed, and keeps its label and tracking numbers. */
  readonly book: (id: Shipment.ShipmentId, input: Shipment.BookInput, version?: number) => Changed;
  /** Lets it leave: its stock goes to the customer. */
  readonly ship: (id: Shipment.ShipmentId, input?: Shipment.ShipInput, version?: number) => Changed;
  /** Where its carrier says it is. */
  readonly track: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<
    Carriers.Tracking,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Says that it arrived. */
  readonly deliver: (id: Shipment.ShipmentId, version?: number) => Changed;
  /** Cancels a shipment that has yet to leave. */
  readonly cancel: (
    id: Shipment.ShipmentId,
    reason?: StockRecord.Text,
    version?: number,
  ) => Changed;
  /** What the note that goes with it says. */
  readonly deliveryNote: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<
    Shipment.DeliveryNote,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** The shipment with this id. */
  readonly get: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<Shipment.Shipment, ReadError, Parties.CallContext>;
  /** One page of the tenant's that match. */
  readonly find: (
    query: ShipmentRepository.ShipmentQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Shipment.Shipment>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Shipments} service.
 *
 * @example
 * ```ts
 * import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
 *
 * console.log(Shipments.actions.action("ship")); // "shipment:ship"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Shipments extends Context.Service<Shipments, Service>()(
  "@effect-biz/inventory/Shipments/Shipments",
) {}

const dependencies = Effect.all(
  {
    filing,
    repository: Effect.service(ShipmentRepository.ShipmentRepository),
    addresses: Effect.service(ShippingAddresses.ShippingAddresses),
    carriers: Effect.service(Carriers.Carriers),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

type Input = NonNullable<Shipment.PackInput["packages"]>[number];

const changed = (
  shipment: Shipment.Shipment,
  changes: Partial<Shipment.Shipment>,
  eventOf: (next: Shipment.Shipment) => Happened,
): Decided<Shipment.Shipment> => {
  const next = new Shipment.Shipment({ ...fieldsOf(shipment), ...changes });
  return { next, events: [eventOf(next)] };
};

const updated = (next: Shipment.Shipment) =>
  happened(ShipmentEvent.Updated, ShipmentEvent.payloadOf(next));

const packageOf = (input: Input): Shipment.Package => ({
  reference: Option.fromUndefinedOr(input.reference),
  weight: Option.fromUndefinedOr(input.weight),
  dimensions: Option.fromUndefinedOr(input.dimensions),
  contents: input.contents,
  trackingNumber: Option.none(),
});

/** Whether packages hold just what was picked. */
const holdAll = (
  packages: ReadonlyArray<Shipment.Package>,
  lines: ReadonlyArray<Shipment.ShipmentLine>,
) => {
  const contents = Arr.flatMap(packages, (each) => each.contents);
  return (
    Arr.every(contents, ({ lineId }) => Arr.some(lines, ({ id }) => id === lineId)) &&
    Arr.every(lines, ({ id, quantity }) =>
      BigDecimal.equals(
        BigDecimal.sumAll(
          Arr.flatMap(contents, (each) => (each.lineId === id ? [each.quantity] : [])),
        ),
        quantity,
      ),
    )
  );
};

const lineOf = (shipment: Shipment.Shipment, lineId: StockRecord.LineId) =>
  Effect.fromOption(
    Arr.findFirst(shipment.lines, ({ id }) => id === lineId),
    () => violation("unknown-line", "The shipment has no such line", { lineId }),
  );

/** Refuses orders for different people, or for different addresses of theirs. */
const recipientOf = (reservations: ReadonlyArray<Reservation.Reservation>) => {
  const recipients = Arr.dedupe(Arr.map(reservations, ({ recipient }) => recipient));
  return Effect.as(
    refuseIf(recipients.length > 1, () =>
      violation("different-recipients", "What goes together goes to one address"),
    ),
    Option.flatten(Arr.head(recipients)),
  );
};

/** Refuses some of an order that is to go out all at once. */
const checkComplete = (
  reservations: ReadonlyArray<Reservation.Reservation>,
  lines: ReadonlyArray<Pick<Shipment.ShipmentLine, "reservationId" | "quantity">>,
  warehouseId: Shipment.Shipment["warehouseId"],
) => {
  const isAll = (reservation: Reservation.Reservation) =>
    !reservation.isShort &&
    (reservation.warehouseId !== warehouseId ||
      BigDecimal.isZero(Reservation.openOf(reservation)) ||
      Arr.some(
        lines,
        ({ reservationId, quantity }) =>
          reservationId === reservation.id &&
          BigDecimal.equals(quantity, Reservation.openOf(reservation)),
      ));
  const partial = Arr.findFirst(
    reservations,
    (each) => each.shipsComplete && each.status !== "released" && !isAll(each),
  );
  return Option.match(partial, {
    onNone: () => Effect.void,
    onSome: ({ documentId }) =>
      violation("ships-complete", "The order goes out all at once", { documentId }),
  });
};

const serviceOf = ({
  filing: { books, of },
  repository,
  addresses,
  carriers,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const allocating = allocator(books);
  const { create, change } = of(Shipment.ENTITY, Shipment.documentType, repository);

  /** The shipments that have yet to leave with something for some orders, the first made first. */
  const waitingFor = (documentIds: ReadonlyArray<string>) =>
    Effect.map(
      rowsOf((page) => repository.find({ documentIds, in: { status: Picking.waiting } }, page)),
      (all) =>
        Arr.sort(
          all,
          O.mapInput(O.String, ({ id }: Shipment.Shipment) => id),
        ),
    );

  /** What each line of what waits for the orders of some shipments is to take next. */
  const suggestionsOf = Effect.fnUntraced(function* (shipments: ReadonlyArray<Shipment.Shipment>) {
    const lines = Arr.flatMap(shipments, (each) => each.lines);
    const reservations = yield* books.reservations.getMany(
      Arr.dedupe(Arr.map(lines, ({ reservationId }) => reservationId)),
    );
    const others = yield* waitingFor(Arr.dedupe(Arr.map(lines, ({ documentId }) => documentId)));
    return Picking.picksOf(shipments, Picking.suggestionsFor(reservations, others));
  });

  /** What is set aside for some orders in a warehouse and in no other shipment, or what of it was asked for. */
  const wantedOf = Effect.fnUntraced(function* (
    reservations: ReadonlyArray<Reservation.Reservation>,
    { warehouseId, documentIds, lines }: Shipment.CreateInput,
  ) {
    const others = yield* waitingFor(documentIds);
    const free = Arr.flatMap(reservations, (reservation) => {
      const quantity = Picking.unclaimedOf(reservation, others);
      return reservation.warehouseId === warehouseId && BigDecimal.isPositive(quantity)
        ? [{ reservation, quantity }]
        : [];
    });
    if (lines === undefined) return free;
    yield* refuseIf(
      Arr.dedupe(Arr.map(lines, ({ reservationId }) => reservationId)).length < lines.length,
      () => violation("same-reservation", "Name each reservation once"),
    );
    return yield* Effect.forEach(
      lines,
      ({ reservationId, quantity }) =>
        Effect.fromOption(
          Option.map(
            Arr.findFirst(
              free,
              (each) =>
                each.reservation.id === reservationId &&
                BigDecimal.isGreaterThanOrEqualTo(each.quantity, quantity),
            ),
            ({ reservation }) => ({ reservation, quantity }),
          ),
          () =>
            violation("not-set-aside", "So much of it is not set aside for these orders", {
              reservationId,
            }),
        ),
      { concurrency: 1 },
    );
  });

  /** Lets what was picked of each line leave its warehouse. */
  const leave = Effect.fnUntraced(function* (book: Book, shipment: Shipment.Shipment) {
    const { warehouseId, lines } = shipment;
    const leaving = yield* Effect.forEach(
      lines,
      Effect.fnUntraced(function* ({ id, reservationId, variantId, unit, picks }) {
        return Arr.map(
          yield* allocating.fulfil(book, reservationId, picks),
          ({ locationId, lotId, quantity, reserved }): Line => ({
            variantId,
            quantity: new Quantity.Quantity({ amount: quantity, unit }),
            from: placeIn(warehouseId, locationId),
            to: placeOutside("customer"),
            reserved,
            sourceLineId: id,
            ...(Option.isSome(lotId) && { lotId: lotId.value }),
          }),
        );
      }),
      { concurrency: 1 },
    );
    const posting = yield* book.post({
      kind: "issue",
      source: { kind: Shipment.ENTITY, id: shipment.id },
      lines: Arr.flatten(leaving),
    });
    // What was picked elsewhere leaves what was set aside to others.
    yield* allocating.allocate(
      book,
      warehouseId,
      Arr.dedupe(Arr.map(lines, ({ variantId }) => variantId)),
    );
    return posting;
  });

  const pickLine = Effect.fnUntraced(function* (
    book: Book,
    shipment: Shipment.Shipment,
    {
      lineId,
      ...pick
    }: Pick<Reservation.Allocation, "locationId" | "lotId" | "quantity"> & {
      readonly lineId: StockRecord.LineId;
    },
  ) {
    const line = yield* lineOf(shipment, lineId);
    yield* book.checkPlace(placeIn(shipment.warehouseId, pick.locationId), false);
    const { tracking } = yield* book.productOf(line.variantId);
    yield* refuseIf(tracking.mode !== "none" && Option.isNone(pick.lotId), () =>
      violation("lot-needed", "Say which lot it is of", { lineId }),
    );
    const next = Picking.withPick(line, pick);
    yield* refuseIf(BigDecimal.isGreaterThan(Shipment.pickedOf(next), line.quantity), () =>
      violation("more-than-asked", "That is more than is to go", { lineId }),
    );
    return new Shipment.Shipment({
      ...fieldsOf(shipment),
      lines: Arr.map(shipment.lines, (each) => (each.id === lineId ? next : each)),
    });
  });

  const readable = Effect.fnUntraced(function* (id: Shipment.ShipmentId) {
    yield* authorize("read", id);
    return yield* repository.get(id);
  });

  const consigned = Effect.fnUntraced(function* (shipment: Shipment.Shipment) {
    return { shipment, warehouse: yield* books.warehouses.get(shipment.warehouseId) };
  });

  return {
    create: Effect.fn("Shipments.create")(function* (raw) {
      const input = yield* validated(Shipment.CreateInput, raw);
      yield* authorize("create", "*");
      const { warehouseId, documentIds } = input;
      const shipTo: Option.Option<PartySnapshot.PartySnapshot> =
        input.shipTo === undefined
          ? yield* addresses.shipTo(Arr.headNonEmpty(documentIds))
          : Option.some(input.shipTo);
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          yield* book.warehouseOf(warehouseId);
          const reservations = Arr.filter(
            yield* rowsOf((page) =>
              books.reservations.find(
                {
                  eq: { companyId: blank.companyId, demand: "sales-order" },
                  in: { documentId: documentIds },
                },
                page,
              ),
            ),
            ({ status }) => status !== "released",
          );
          const wanted = yield* wantedOf(reservations, input);
          yield* refuseIf(!Arr.isReadonlyArrayNonEmpty(wanted), () =>
            violation("nothing-set-aside", "Nothing more is set aside there for these orders"),
          );
          yield* refuseIf(wanted.length > StockRecord.maxLines, () =>
            violation("too-many-lines", "Ship it in parts"),
          );
          const lines = yield* Effect.forEach(
            wanted,
            Effect.fnUntraced(function* ({ reservation, quantity }) {
              return {
                id: yield* book.generate(StockRecord.LineId),
                reservationId: reservation.id,
                documentId: reservation.documentId,
                documentLineId: reservation.lineId,
                variantId: reservation.variantId,
                unit: reservation.unit,
                quantity,
                picks: [],
              } satisfies Shipment.ShipmentLine;
            }),
            { concurrency: 1 },
          );
          yield* checkComplete(reservations, lines, warehouseId);
          const next = new Shipment.Shipment({
            ...blank,
            id: yield* book.generate(Shipment.ShipmentId),
            warehouseId,
            status: "draft",
            recipient: yield* recipientOf(Arr.map(wanted, ({ reservation }) => reservation)),
            shipTo,
            plannedOn: Option.fromUndefinedOr(input.plannedOn),
            lines,
            packages: [],
            carriage: Option.none(),
            postingId: Option.none(),
            shipped: Option.none(),
            delivered: Option.none(),
            cancelled: Option.none(),
          });
          return {
            next,
            events: [happened(ShipmentEvent.Created, ShipmentEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fn("Shipments.update")(function* (id, raw, version) {
      const { shipTo, plannedOn } = yield* validated(Shipment.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change({ id, version, command: "update" }, Picking.waiting, (_, shipment) =>
        Effect.succeed(
          changed(
            shipment,
            {
              ...(shipTo !== undefined && { shipTo: Option.some(shipTo) }),
              ...(plannedOn !== undefined && { plannedOn }),
            },
            updated,
          ),
        ),
      );
    }),
    start: Effect.fn("Shipments.start")(function* (id, version) {
      yield* authorize("pick", id);
      return yield* change({ id, version, command: "start" }, ["draft"], (_, shipment) =>
        Effect.succeed(
          changed(shipment, { status: "picking" }, (next) =>
            happened(ShipmentEvent.PickingStarted, ShipmentEvent.payloadOf(next)),
          ),
        ),
      );
    }),
    pickList: Effect.fn("Shipments.pickList")(function* (ids) {
      yield* refuseIf(ids.length > 50, () =>
        violation("too-many-shipments", "Pick at most 50 shipments at once"),
      );
      const shipments = yield* Effect.forEach(Arr.dedupe(ids), readable, { concurrency: 1 });
      const open = Arr.filter(
        shipments,
        ({ status }) => status === "draft" || status === "picking",
      );
      const picks = yield* suggestionsOf(open);
      const locations = HashMap.fromIterable(
        Arr.map(
          yield* books.locations.getMany(
            Arr.dedupe(
              Arr.flatMap(picks, (each) => Arr.map(each.picks, ({ locationId }) => locationId)),
            ),
          ),
          ({ id, code }) => [id, code] as const,
        ),
      );
      const tasks = Arr.flatMap(picks, ({ shipmentId, line, picks: those }) =>
        Arr.map(those, ({ locationId, lotId, quantity }): Shipment.Task => ({
          shipmentId,
          lineId: line.id,
          locationId,
          location: Option.getOrElse(HashMap.get(locations, locationId), () => ""),
          variantId: line.variantId,
          lotId,
          quantity: new Quantity.Quantity({ amount: quantity, unit: line.unit }),
        })),
      );
      return {
        tasks: Arr.sort(
          tasks,
          O.combineAll([
            O.mapInput(O.String, ({ location }: Shipment.Task) => location),
            O.mapInput(O.String, ({ variantId }: Shipment.Task) => variantId),
            O.mapInput(O.String, ({ lineId }: Shipment.Task) => lineId),
          ]),
        ),
        short: Arr.flatMap(picks, ({ shipmentId, line, short }) =>
          BigDecimal.isPositive(short) ? [{ shipmentId, lineId: line.id, quantity: short }] : [],
        ),
      };
    }),
    pick: Effect.fn("Shipments.pick")(function* (id, raw = {}, version) {
      const { lines } = yield* validated(Shipment.PickInput, raw);
      yield* authorize("pick", id);
      return yield* change(
        { id, version, command: "pick" },
        ["draft", "picking"],
        Effect.fnUntraced(function* (book, shipment) {
          const picks =
            lines === undefined
              ? Arr.flatMap(yield* suggestionsOf([shipment]), ({ line, picks: those }) =>
                  Arr.map(those, (each) => ({
                    ...each,
                    lineId: line.id,
                    // What was picked there before is said again with it.
                    quantity: BigDecimal.sum(
                      each.quantity,
                      BigDecimal.sumAll(
                        Arr.map(
                          Arr.filter(line.picks, Picking.isAt(each)),
                          ({ quantity }) => quantity,
                        ),
                      ),
                    ),
                  })),
                )
              : Arr.map(lines, ({ lotId, ...each }) => ({
                  ...each,
                  lotId: Option.fromUndefinedOr(lotId),
                }));
          const picked = yield* Effect.reduce(
            picks,
            () => shipment,
            (so, each) => pickLine(book, so, each),
          );
          return changed(picked, { status: "picking" }, updated);
        }),
      );
    }),
    pack: Effect.fn("Shipments.pack")(function* (id, raw = {}, version) {
      const input = yield* validated(Shipment.PackInput, raw);
      yield* authorize("pack", id);
      return yield* change(
        { id, version, command: "pack" },
        ["picking"],
        Effect.fnUntraced(function* (_book, shipment) {
          const lines = Arr.flatMap(shipment.lines, (line) => {
            const quantity = Shipment.pickedOf(line);
            return BigDecimal.isPositive(quantity) ? [{ ...line, quantity }] : [];
          });
          yield* refuseIf(!Arr.isReadonlyArrayNonEmpty(lines), () =>
            violation("nothing-picked", "Nothing was picked", { shipmentId: id }),
          );
          const everything = Arr.map(lines, ({ id: lineId, quantity }) => ({ lineId, quantity }));
          const packages = Arr.map(input.packages ?? [{ contents: everything }], packageOf);
          yield* refuseIf(!holdAll(packages, lines), () =>
            violation("not-as-picked", "The packages do not hold what was picked", {
              shipmentId: id,
            }),
          );
          return changed(shipment, { status: "packed", lines, packages }, (next) =>
            happened(ShipmentEvent.Packed, ShipmentEvent.filledOf(next)),
          );
        }),
      );
    }),
    quote: Effect.fn("Shipments.quote")(function* (id) {
      return yield* carriers.quote(yield* consigned(yield* readable(id)));
    }),
    book: Effect.fn("Shipments.book")(function* (id, raw, version) {
      const { carrier, service } = yield* validated(Shipment.BookInput, raw);
      yield* authorize("book", id);
      const shipment = yield* repository.get(id);
      yield* refuseIf(shipment.status !== "packed", () =>
        violation("not-packed", "It is not packed yet, or has left", { shipmentId: id }),
      );
      const label = yield* carriers.createLabel({
        ...(yield* consigned(shipment)),
        carrier,
        service,
        // Packing is once: the same packages with the same service are one booking.
        idempotencyKey: [id, carrier, service].join("/"),
      });
      return yield* change({ id, version, command: "book" }, ["packed"], (_, current) =>
        Effect.succeed(
          changed(
            current,
            {
              carriage: Option.some({
                carrier,
                service: Option.some(service),
                trackingNumber: Option.some(label.trackingNumber),
                label: label.label,
              }),
              packages: Arr.map(current.packages, (each, index) => ({
                ...each,
                trackingNumber: Arr.get(label.packages, index),
              })),
            },
            updated,
          ),
        ),
      );
    }),
    ship: Effect.fn("Shipments.ship")(function* (id, raw = {}, version) {
      const { carrier, service, trackingNumber } = yield* validated(Shipment.ShipInput, raw);
      yield* authorize("ship", id);
      return yield* change(
        { id, version, command: "ship" },
        ["packed"],
        Effect.fnUntraced(function* (book, shipment) {
          const posting = yield* leave(book, shipment);
          return changed(
            shipment,
            {
              status: "shipped",
              postingId: Option.some(posting.id),
              shipped: Option.some({ ...(yield* Audit.stamp), reason: Option.none() }),
              ...(carrier !== undefined && {
                carriage: Option.some({
                  carrier,
                  service: Option.fromUndefinedOr(service),
                  trackingNumber: Option.fromUndefinedOr(trackingNumber),
                  label: Option.none(),
                }),
              }),
            },
            (next) => happened(ShipmentEvent.Shipped, ShipmentEvent.filledOf(next)),
          );
        }),
      );
    }),
    track: Effect.fn("Shipments.track")(function* (id) {
      const { carriage } = yield* readable(id);
      const tracked = Option.flatMap(carriage, ({ carrier, trackingNumber }) =>
        Option.map(trackingNumber, (number) => ({ carrier, number })),
      );
      const { carrier, number } = yield* Effect.fromOption(tracked, () =>
        violation("not-tracked", "It has no tracking number", { shipmentId: id }),
      );
      return yield* carriers.track(carrier, number);
    }),
    deliver: Effect.fn("Shipments.deliver")(function* (id, version) {
      yield* authorize("deliver", id);
      return yield* change(
        { id, version, command: "deliver" },
        ["shipped"],
        Effect.fnUntraced(function* (_book, shipment) {
          const delivered = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
          return changed(shipment, { status: "delivered", delivered }, (next) =>
            happened(ShipmentEvent.Delivered, ShipmentEvent.filledOf(next)),
          );
        }),
      );
    }),
    cancel: Effect.fn("Shipments.cancel")(function* (id, reason, version) {
      yield* authorize("cancel", id);
      return yield* change(
        { id, version, command: "cancel" },
        Picking.waiting,
        Effect.fnUntraced(function* (_book, shipment) {
          const cancelled = Option.some({
            ...(yield* Audit.stamp),
            reason: Option.fromUndefinedOr(reason),
          });
          return changed(shipment, { status: "cancelled", cancelled }, (next) =>
            happened(ShipmentEvent.Cancelled, ShipmentEvent.payloadOf(next)),
          );
        }),
      );
    }),
    deliveryNote: Effect.fn("Shipments.deliveryNote")(function* (id) {
      const shipment = yield* readable(id);
      const { lines, number, shipTo, carriage, packages, status } = shipment;
      const products = yield* productsOf(
        books.products,
        Arr.map(lines, ({ variantId }) => variantId),
      );
      const reservations = yield* books.reservations.getMany(
        Arr.dedupe(Arr.map(lines, ({ reservationId }) => reservationId)),
      );
      const lots = yield* books.lots.getMany(
        Arr.dedupe(
          Arr.flatMap(lines, ({ picks }) =>
            Arr.flatMap(picks, ({ lotId }) => Option.toArray(lotId)),
          ),
        ),
      );
      const hasLeft = status === "shipped" || status === "delivered";
      return {
        shipmentId: id,
        number,
        shipTo,
        carriage,
        packages: packages.length,
        lines: Arr.map(lines, ({ documentId, documentLineId, variantId, unit, ...line }) => {
          const product = HashMap.get(products, variantId);
          const open = Option.match(
            Arr.findFirst(reservations, (each) => each.id === line.reservationId),
            { onNone: () => Decimal.zero, onSome: Reservation.openOf },
          );
          const outstanding = hasLeft ? open : BigDecimal.subtract(open, line.quantity);
          return {
            documentId,
            documentLineId,
            variantId,
            name: Option.match(product, { onNone: () => "", onSome: ({ name }) => name }),
            sku: Option.flatMap(product, ({ variants }) =>
              Option.flatMap(
                Arr.findFirst(variants, (each) => each.id === variantId),
                ({ sku }) => sku,
              ),
            ),
            quantity: new Quantity.Quantity({ amount: line.quantity, unit }),
            outstanding: new Quantity.Quantity({
              amount: BigDecimal.max(outstanding, Decimal.zero),
              unit,
            }),
            lots: Arr.map(
              Arr.filter(lots, (lot) =>
                Arr.some(line.picks, ({ lotId }) => Option.contains(lotId, lot.id)),
              ),
              ({ code }) => code,
            ),
          };
        }),
      };
    }),
    get: Effect.fn("Shipments.get")(readable),
    find: Effect.fn("Shipments.find")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* repository.find(query, request);
    }),
  };
};

/** The {@link Shipments} service's layer. */
export const layer: Layer.Layer<
  Shipments,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Shipments, Effect.map(dependencies, serviceOf));
