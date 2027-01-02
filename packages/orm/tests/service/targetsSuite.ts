/** Integration: response targets, from their configuration to the report, on SQLite, on D1's batch commit and on Postgres. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as ResponseClock from "@thomasfosterau/effect-biz/service/ResponseClock";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  configureTargets as configure,
  as,
  asForm,
  newPerson,
  report,
  request,
  servicesOver,
  takeEvents,
  withCompany,
} from "./fixtures.ts";
import type { Storage } from "./ticketsSuite.ts";

const user = (id: string) => ({ type: "User", id });

const everything = { name: "Everything", when: {} };

/** Moves the case's own time to `iso`. */
type GoTo = (iso: string) => Effect.Effect<void>;

/**
 * Runs a case by a clock of its own. To take `TestClock` from 1970 to the day a
 * case is about would run each of the connection pool's checks in between.
 */
const atOwnTime = <A, E, R>(run: (goTo: GoTo) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const live = yield* Clock.Clock;
    let now = 0;
    const millis = () => now;
    const nanos = () => BigInt(now) * 1_000_000n;
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: millis,
      currentTimeMillis: Effect.sync(millis),
      monotonicTimeNanosUnsafe: nanos,
      monotonicTimeNanos: Effect.sync(nanos),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      sleep: (duration) => TestClock.withLive(live.sleep(duration)),
    };
    const goTo: GoTo = (iso) =>
      Effect.sync(() => {
        now = DateTime.toEpochMillis(DateTime.makeUnsafe(iso));
      });
    return yield* Effect.provideService(run(goTo), Clock.Clock, clock);
  });

/** Opens a ticket of a new person's. */
const open = Effect.fnUntraced(function* (input: Partial<Ticket.OpenInput> = {}) {
  const requesterId = input.requesterId ?? (yield* newPerson("Sam"));
  return yield* (yield* Tickets.Tickets).open({
    ...request,
    channel: "web",
    ...input,
    requesterId,
  });
});

const dueOf = ({ dueAt }: Ticket.Ticket) =>
  Option.getOrUndefined(Option.map(dueAt, DateTime.formatIso));

const decodeSaid = Schema.decodeUnknownSync(
  Schema.Struct({ kind: Schema.String, dueAt: Schema.String }),
);

/** What was said of targets since the last call, without the ids. */
const said = Effect.map(takeEvents, (events) =>
  Array.map(
    Array.filter(events, ({ type }) => type.startsWith("service.ticket.target-")),
    ({ type, payload }) => {
      const { kind, dueAt } = decodeSaid(payload);
      return `${type.replace("service.ticket.target-", "")} ${kind} ${dueAt}`;
    },
  ),
);

/** Registers every case over one storage, each with a store of its own. */
export const targetsSuite = <Failure>({
  name,
  stores,
  guard = () => Effect.void,
}: Storage<Failure>): void => {
  const services = servicesOver(stores);
  layer(services, { buildPerTest: true })(`response targets, ${name}`, (it) => {
    const test = <E>(
      label: string,
      run: (goTo: GoTo) => Effect.Effect<void, E, Layer.Success<typeof services>>,
    ) => it.effect(label, (ctx) => Effect.andThen(guard(ctx), atOwnTime(run)));

    test("are due by the hours, the holidays and what the ticket has waited", (goTo) =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        // Half past four on the Friday before the clocks go forward and a public holiday.
        yield* goTo("2026-10-02T06:30:00Z");
        expect(dueOf(yield* open())).toBe(undefined);
        yield* configure({ ...everything, firstResponse: 60, resolution: 120 });
        const ticket = yield* open();
        expect(dueOf(ticket)).toBe("2026-10-05T22:30:00.000Z");
        // Staff answer at once, and the customer is a day and a half about it.
        yield* tickets.reply(ticket.id, { body: "Which browser?" });
        expect(dueOf(yield* tickets.get(ticket.id))).toBe(undefined);
        yield* goTo("2026-10-06T23:00:00Z");
        yield* tickets.replyAsRequester(ticket.id, { body: "This one." });
        expect(dueOf(yield* tickets.get(ticket.id))).toBe("2026-10-07T01:00:00.000Z");
        yield* goTo("2026-10-06T23:30:00Z");
        yield* tickets.setStatus(ticket.id, "resolved");
        yield* goTo("2026-10-07T23:30:00Z");
        yield* tickets.setStatus(ticket.id, "open");
        expect(dueOf(yield* tickets.get(ticket.id))).toBe("2026-10-08T01:00:00.000Z");
      }).pipe(withCompany, as("ana")));

    test("are announced once, though the job runs twice or late, and send the ticket on", (goTo) =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const targets = yield* TicketTargets.TicketTargets;
        const queues = yield* Queues.Queues;
        const late = yield* queues.create({
          name: "Late",
          members: [user("bo")],
          assignment: "in-turn",
        });
        yield* goTo("2026-07-13T00:00:00Z");
        yield* configure({
          ...everything,
          firstResponse: 60,
          resolution: 120,
          warnBefore: 15,
          escalateTo: late.id,
        });
        const ticket = yield* open();
        yield* takeEvents;
        expect(yield* targets.announceDue).toEqual([]);
        yield* goTo("2026-07-13T00:50:00Z");
        expect(yield* targets.announceDue).toEqual([ticket.id]);
        expect(yield* targets.announceDue).toEqual([]);
        expect(yield* said).toEqual(["near first-response 2026-07-13T01:00:00.000Z"]);
        expect((yield* tickets.get(ticket.id)).queueId).toEqual(Option.none());

        yield* goTo("2026-07-13T01:30:00Z");
        expect(yield* targets.announceDue).toEqual([ticket.id]);
        expect(yield* targets.announceDue).toEqual([]);
        expect(yield* said).toEqual(["missed first-response 2026-07-13T01:00:00.000Z"]);
        const moved = yield* tickets.get(ticket.id);
        expect([moved.queueId, moved.assignee]).toEqual([
          Option.some(late.id),
          Option.some(user("bo")),
        ]);

        // A warning of the other target does not send it on again from where staff have put it.
        const other = yield* queues.create({ name: "Other" });
        yield* tickets.moveToQueue(ticket.id, other.id);
        yield* goTo("2026-07-13T01:50:00Z");
        yield* targets.announceDue;
        expect((yield* tickets.get(ticket.id)).queueId).toEqual(Option.some(other.id));
        expect(yield* said).toEqual(["near resolution 2026-07-13T02:00:00.000Z"]);

        // The job is away while staff resolve the ticket, too late.
        yield* goTo("2026-07-14T00:00:00Z");
        yield* tickets.setStatus(ticket.id, "resolved");
        expect(yield* said).toEqual(["missed resolution 2026-07-13T02:00:00.000Z"]);
        expect(yield* targets.announceDue).toEqual([]);
      }).pipe(withCompany, as("ana")));

    test("list what is due first, and leave out what is not", (goTo) =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        yield* goTo("2026-07-13T00:00:00Z");
        yield* configure(
          { name: "Urgent", when: { priorities: ["urgent"] }, firstResponse: 30 },
          { name: "High", when: { priorities: ["high"] }, firstResponse: 60 },
        );
        const high = yield* open({ priority: "high" });
        const normal = yield* open();
        const urgent = yield* open({ priority: "urgent" });
        const byDue = Effect.map(tickets.find({ sort: [{ field: "dueAt" }] }), ({ items }) =>
          Array.map(items, ({ id }) => id),
        );
        expect(yield* byDue).toEqual([urgent.id, high.id]);
        // A change of priority is a change of target.
        yield* tickets.update(normal.id, { priority: "urgent" });
        yield* tickets.update(urgent.id, { priority: "low" });
        expect(yield* byDue).toEqual([normal.id, high.id]);
      }).pipe(withCompany, as("ana")));

    test("change for open tickets only when staff ask", (goTo) =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const targets = yield* TicketTargets.TicketTargets;
        yield* goTo("2026-07-13T00:00:00Z");
        const before = yield* open();
        const first = yield* configure({ ...everything, firstResponse: 60 });
        const ticket = yield* open();
        const done = yield* open();
        yield* tickets.setStatus(done.id, "resolved");
        yield* goTo("2026-07-13T00:30:00Z");
        const [kept] = first.targets;
        const second = yield* configure({
          ...everything,
          ...(kept !== undefined && { id: kept.id }),
          firstResponse: 120,
        });
        expect(second.targets[0]?.id).toBe(kept?.id);
        expect(dueOf(yield* tickets.get(ticket.id))).toBe("2026-07-13T01:00:00.000Z");
        expect(yield* targets.applyToOpen).toEqual([before.id, ticket.id]);
        expect(yield* targets.applyToOpen).toEqual([]);
        // The half hour it has waited counts; a ticket without a clock begins one.
        expect(dueOf(yield* tickets.get(ticket.id))).toBe("2026-07-13T02:00:00.000Z");
        expect(dueOf(yield* tickets.get(before.id))).toBe("2026-07-13T02:30:00.000Z");
      }).pipe(withCompany, as("ana")));

    test("know a customer by their group, and a guest by nothing", (goTo) =>
      Effect.gen(function* () {
        const profiles = yield* Profiles.Profiles;
        const tickets = yield* Tickets.Tickets;
        yield* goTo("2026-07-13T00:00:00Z");
        yield* configure({ name: "VIP", when: { customerGroups: ["vip"] }, firstResponse: 30 });
        const sam = yield* newPerson("Sam");
        yield* profiles.setCustomerProfile(yield* Tenancy.currentCompany, sam, { group: "vip" });
        expect(dueOf(yield* open({ requesterId: sam }))).toBe("2026-07-13T00:30:00.000Z");
        const { ticketId } = yield* tickets
          .openAsGuest({ ...request, email: "sam@example.com" })
          .pipe(asForm);
        expect(dueOf(yield* tickets.get(ticketId))).toBe(undefined);
      }).pipe(withCompany, as("ana")));

    test("name only queues and targets that there are", () =>
      Effect.gen(function* () {
        const queues = yield* Queues.Queues;
        const late = yield* queues.create({ name: "Late" });
        yield* configure({ ...everything, firstResponse: 60, escalateTo: late.id });
        expect(yield* Effect.flip(queues.archive(late.id))).toMatchObject({
          code: "service.queue-in-use",
        });
        yield* configure({ ...everything, firstResponse: 60 });
        yield* queues.archive(late.id);
        expect(
          yield* Effect.flip(configure({ ...everything, firstResponse: 60, escalateTo: late.id })),
        ).toMatchObject({ code: "service.unknown-queue" });
        const unknown = ResponseClock.TargetId.make(late.id);
        expect(yield* Effect.flip(configure({ ...everything, id: unknown }))).toMatchObject({
          _tag: "ValidationError",
        });
      }).pipe(withCompany, as("ana")));

    test("are counted in the report, the same when it is written again", (goTo) =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const companyId = yield* Tenancy.currentCompany;
        const reports = yield* TicketReports.TicketReports;
        yield* goTo("2026-07-13T00:00:00Z");
        yield* configure({ ...everything, firstResponse: 60, resolution: 120 });
        const quick = yield* open();
        const slow = yield* open({ priority: "high" });
        yield* open();
        yield* goTo("2026-07-13T00:30:00Z");
        yield* tickets.setStatus(quick.id, "resolved");
        yield* goTo("2026-07-13T01:30:00Z");
        yield* tickets.reply(slow.id, { body: "Sorry to keep you." });
        yield* report();
        const rows = Effect.map(
          reports.targets({
            companyId,
            dimensions: ["day", "priority", "queue", "kind", "outcome"],
            measures: ["targets"],
          }),
          ({ items }) =>
            Array.map(
              items,
              ({ day, priority, queue, kind, outcome, targets }) =>
                `${day} ${priority} ${queue} ${kind} ${outcome} ${targets}`,
            ),
        );
        const expected = [
          "2026-07-13 high none first-response missed 1",
          "2026-07-13 normal none first-response met 1",
          "2026-07-13 normal none resolution met 1",
        ];
        expect(Array.sort(yield* rows, Order.String)).toEqual(expected);
        expect(yield* TicketReports.rebuildTargets(companyId)).toBe(3);
        expect(Array.sort(yield* rows, Order.String)).toEqual(expected);
        // Opened again in time, it is neither met nor missed.
        yield* tickets.setStatus(quick.id, "open");
        yield* report();
        expect(yield* rows).toHaveLength(2);
      }).pipe(withCompany, as("ana")));
  });
};
