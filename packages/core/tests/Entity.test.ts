import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Actor from "../src/Actor.ts";
import * as Audit from "../src/Audit.ts";
import * as BizError from "../src/BizError.ts";
import * as DomainEvent from "../src/DomainEvent.ts";
import * as Entity from "../src/Entity.ts";
import * as EventRecorder from "../src/EventRecorder.ts";
import * as Id from "../src/Id.ts";
import * as Memory from "../src/Memory.ts";
import * as Outbox from "../src/Outbox.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as UnitOfWork from "../src/UnitOfWork.ts";

const Ticket = Schema.Struct({
  id: Schema.String,
  subject: Schema.String,
  isOpen: Schema.Boolean,
  audit: Audit.AuditFields,
});

type Ticket = typeof Ticket.Type;

const Closed = DomainEvent.make(
  "support.ticket.closed",
  Schema.Struct({ closedOn: Schema.String }),
);

const TicketEntity = Entity.make("Ticket", Ticket, { events: [Closed] });

class Close extends Schema.TaggedClass<Close, { readonly brand: unique symbol }>()("Close", {
  on: Schema.String,
}) {}

class Reopen extends Schema.TaggedClass<Reopen, { readonly brand: unique symbol }>()(
  "Reopen",
  {},
) {}

const aggregate = TicketEntity.aggregate
  .handles(Close, (ticket, { on }) =>
    Effect.succeed(
      ticket.fields.isOpen
        ? Decision.accept(Type.patch(ticket, { isOpen: false }), [
            Closed.happened({ closedOn: on }),
          ])
        : Decision.unchanged,
    ),
  )
  .handles(Reopen, () =>
    Effect.fail(new BizError.BusinessRuleViolation({ code: "support.closed", reason: "closed" })),
  );

const makeTickets = Effect.map(Memory.makeStore<string, Ticket>(), (store) =>
  Memory.repository(store, TicketEntity),
);

class Tickets extends Context.Service<Tickets, Effect.Success<typeof makeTickets>>()(
  "test/Tickets",
) {}

const services = Layer.mergeAll(
  Layer.effect(Tickets, makeTickets),
  UnitOfWork.layerMemory,
  EventRecorder.layer,
).pipe(
  Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layerSequential)),
  Layer.provideMerge(Layer.succeed(Actor.CurrentActor, Actor.system("agent"))),
);

const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

const seed = Effect.fn("seed")(function* () {
  const tickets = yield* Tickets;
  yield* tickets.insert({ id: "t1", subject: "Lost", isOpen: true, audit: yield* Audit.created });

  return tickets;
});

/** Every envelope recorded so far. */
const recorded = Effect.flatMap(Effect.service(Outbox.Outbox), (outbox) =>
  Effect.map(
    outbox.claimBatch({
      owner: "test",
      subscriptions: [{ name: "test", types: [Closed.type] }],
      limit: 10,
      leaseFor: 0,
    }),
    Array.map(({ envelope }) => envelope),
  ),
);

layer(services, { buildPerTest: true })("Entity.Repository.execute", (it) => {
  it.effect("commits a domain command and records its event at the version it made", () =>
    Effect.gen(function* () {
      const tickets = yield* seed();
      const closed = yield* tickets
        .execute(aggregate, "t1", new Close({ on: "2026-01-01" }), 1)
        .pipe(UnitOfWork.transaction, DomainEvent.withCorrelation("request-1"));
      expect([closed.isOpen, closed.audit.version, closed.audit.updatedBy]).toEqual([
        false,
        2,
        "agent",
      ]);
      expect(yield* tickets.get("t1")).toEqual(closed);
      const [envelope, ...rest] = yield* recorded;
      expect(rest).toEqual([]);
      expect(envelope).toMatchObject({
        type: "support.ticket.closed",
        version: 1,
        tenantId: tenant,
        correlationId: "request-1",
        aggregate: { kind: "Ticket", id: "t1", version: 2 },
        actor: { kind: "system", id: "agent" },
      });
      const event = yield* Closed.decode(yield* Effect.fromNullishOr(envelope));
      expect(event.payload).toEqual({ closedOn: "2026-01-01" });
    }).pipe(Tenancy.withTenant(tenant)),
  );

  it.effect("writes and records nothing for an unchanged decision, a rejection or a rollback", () =>
    Effect.gen(function* () {
      const tickets = yield* seed();
      const close = tickets.execute(aggregate, "t1", new Close({ on: "2026-01-01" }));
      yield* Effect.flip(
        UnitOfWork.transaction(
          Effect.andThen(close, Effect.fail(new BizError.Unavailable({ service: "test" }))),
        ),
      );
      const rejected = yield* Effect.flip(tickets.execute(aggregate, "t1", new Reopen()));
      expect(rejected._tag).toBe("BusinessRuleViolation");
      expect((yield* tickets.get("t1")).audit.version).toBe(1);
      expect(yield* recorded).toEqual([]);
      yield* close;
      expect((yield* close).audit.version).toBe(2);
      expect(yield* recorded).toHaveLength(1);
    }).pipe(Tenancy.withTenant(tenant)),
  );

  it.effect(
    "names a stale version, an archived entity and another tenant's in this family's errors",
    () =>
      Effect.gen(function* () {
        const tickets = yield* seed();
        const close = (version?: number) =>
          Effect.flip(tickets.execute(aggregate, "t1", new Close({ on: "2026-01-01" }), version));
        expect(yield* close(3)).toEqual(
          new BizError.ConcurrencyConflict({ entity: "Ticket", id: "t1", expected: 3, actual: 1 }),
        );
        expect(yield* close().pipe(Tenancy.withTenant(other))).toEqual(
          new BizError.NotFound({ entity: "Ticket", id: "t1" }),
        );
        yield* tickets.archive("t1", 1);
        expect(yield* close()).toEqual(
          new BizError.InvalidTransition({
            entity: "Ticket",
            id: "t1",
            from: "archived",
            command: "close",
          }),
        );
      }).pipe(Tenancy.withTenant(tenant)),
  );
});

layer(services, { buildPerTest: true })("UnitOfWork.transaction", (it) => {
  it.effect("drops only a failed nested call's writes when the outer command recovers", () =>
    Effect.gen(function* () {
      const tickets = yield* Tickets;
      const audit = yield* Audit.created;
      const insert = (id: string) => tickets.insert({ id, subject: id, isOpen: true, audit });
      yield* UnitOfWork.transaction(
        Effect.gen(function* () {
          yield* insert("outer");
          yield* Effect.ignore(
            UnitOfWork.transaction(
              Effect.andThen(
                insert("inner"),
                Effect.fail(new BizError.Unavailable({ service: "test" })),
              ),
            ),
          );
        }),
      );
      expect((yield* tickets.find({})).items.map(({ id }) => id)).toEqual(["outer"]);
    }).pipe(Tenancy.withTenant(tenant)),
  );

  it.effect("shares one transaction with a host's own effect-domain commands", () =>
    Effect.gen(function* () {
      const tickets = yield* Tickets;
      const audit = yield* Audit.created;
      const failure = yield* Effect.flip(
        Transaction.atomically(
          Effect.andThen(
            tickets.insert({ id: "t1", subject: "Lost", isOpen: true, audit }),
            Effect.fail(new BizError.Unavailable({ service: "test" })),
          ),
        ),
      );
      expect(failure._tag).toBe("Unavailable");
      expect((yield* tickets.find({})).items).toEqual([]);
    }).pipe(Tenancy.withTenant(tenant)),
  );
});
