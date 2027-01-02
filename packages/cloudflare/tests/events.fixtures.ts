import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";

/** The tenant that the events are of. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

export const OrderConfirmed = DomainEvent.make(
  "test.order.confirmed",
  Schema.Struct({ orderId: Schema.String, note: Schema.String }),
);

let events = 0;

/** A new event about an order. */
export const eventOf = (orderId: string, note = ""): CloudEvent.CloudEvent => {
  events += 1;
  return CloudEvent.fromEnvelope(
    new DomainEvent.Envelope({
      eventId: DomainEvent.EventId.make(
        `00000000-0000-7000-8000-${String(events).padStart(12, "0")}`,
      ),
      type: OrderConfirmed.type,
      version: OrderConfirmed.version,
      tenantId: tenant,
      companyId: Option.none(),
      aggregate: new DomainEvent.AggregateRef({ kind: "Order", id: orderId, version: 1 }),
      occurredAt: DateTime.makeUnsafe(0),
      actor: new DomainEvent.ActorRef({ kind: "user", id: "u-1" }),
      correlationId: "request-1",
      causationId: Option.none(),
      payload: { orderId, note },
    }),
  );
};
