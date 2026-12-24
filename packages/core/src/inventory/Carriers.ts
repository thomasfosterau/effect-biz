/**
 * The port to those who carry shipments: what they ask, their labels, and
 * where a shipment is. The host, or a package for one carrier, provides it.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Money from "../Money.js";
import type * as Tenancy from "../Tenancy.js";
import { violation } from "./internal/service.js";
import type * as Shipment from "./Shipment.js";
import type * as Warehouse from "./Warehouse.js";

/** What a carrier is asked to carry. */
export interface Consignment {
  /** The shipment, with its packages and whom it goes to. */
  readonly shipment: Shipment.Shipment;
  /** The warehouse it leaves from. */
  readonly warehouse: Warehouse.Warehouse;
}

/** What a carrier asks for one of its services. */
export const Quote = Schema.Struct({
  /** The carrier, by the host's code. */
  carrier: Schema.String,
  /** The service. */
  service: Schema.String,
  /** What it costs. */
  price: Money.Money,
  /** When it would arrive. */
  arrivesOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
});

/** What a carrier asks for one of its services. */
export type Quote = typeof Quote.Type;

/** Which service to book. */
export interface Booking extends Consignment {
  /** The carrier, by the host's code. */
  readonly carrier: string;
  /** The service. */
  readonly service: string;
  /** The same each time the same label is asked for, so that it is booked once. */
  readonly idempotencyKey: string;
}

/** What a carrier gives for a booking. */
export interface Label {
  /** What it tracks the shipment by. */
  readonly trackingNumber: string;
  /** What it tracks each package by, in their order; none for a carrier that does not. */
  readonly packages: ReadonlyArray<string>;
  /** Where the label is, as its reference or the host's. */
  readonly label: Option.Option<string>;
}

/** Where a carrier says that a shipment is. */
export const Tracking = Schema.Struct({
  /** How far it is. */
  status: Schema.Literals(["booked", "in-transit", "delivered", "failed"]),
  /** When it got there. */
  at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
});

/** Where a carrier says that a shipment is. */
export type Tracking = typeof Tracking.Type;

type Asked<A> = Effect.Effect<
  A,
  BizError.Unavailable | BizError.BusinessRuleViolation,
  Tenancy.TenantContext
>;

/** The port to carriers. */
export class Carriers extends Context.Service<
  Carriers,
  {
    /** What each service that would carry it costs. */
    readonly quote: (consignment: Consignment) => Asked<ReadonlyArray<Quote>>;
    /** Books a service. */
    readonly createLabel: (booking: Booking) => Asked<Label>;
    /** Where a shipment is. */
    readonly track: (carrier: string, trackingNumber: string) => Asked<Tracking>;
  }
>()("@effect-biz/inventory/Carriers/Carriers") {}

const none = Effect.suspend(() => violation("no-carriers", "No carrier is set up"));

/**
 * No carriers: whoever ships writes the tracking number down.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Carriers.Carriers.use((carriers) => carriers.track("post", "33ABC")).pipe(
 *   Effect.flip,
 *   Effect.provide(Carriers.layerNone),
 *   Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 * );
 * console.log(Effect.runSync(program).message);
 * ```
 */
export const layerNone: Layer.Layer<Carriers> = Layer.succeed(
  Carriers,
  Carriers.of({ quote: () => none, createLabel: () => none, track: () => none }),
);
