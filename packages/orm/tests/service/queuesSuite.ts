/** What queues and routing do, whatever stores them: run on SQLite, on D1's batch commit and on Postgres. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as TicketSubscriber from "../../src/service/TicketSubscriber.ts";
import {
  as,
  asForm,
  newOrganisation,
  newPerson,
  request,
  routeOpened,
  servicesOver,
  takeEvents,
  withCompany,
} from "./fixtures.ts";
import type { Storage } from "./ticketsSuite.ts";

const user = (id: string) => ({ type: "User", id });
const [ana, bo, cy] = [user("ana"), user("bo"), user("cy")];

const isInvalid = Schema.is(BizError.ValidationError);

/** A queue of the current company, and the rules that send everything to it. */
const everythingTo = Effect.fnUntraced(function* (input: Queue.CreateInput) {
  const queue = yield* (yield* Queues.Queues).create(input);
  yield* (yield* TicketRouting.TicketRouting).configure({ defaultQueueId: Option.some(queue.id) });

  return queue;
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

const assigneeOf = Effect.fnUntraced(function* ({ id }: Pick<Ticket.Ticket, "id">) {
  const { assignee } = yield* (yield* Tickets.Tickets).get(id);

  return Option.getOrUndefined(Option.map(assignee, (account) => account.id));
});

/** Registers every case over one storage, each with a store of its own. */
export const queuesSuite = <Failure>({
  name,
  stores,
  guard = () => Effect.void,
}: Storage<Failure>): void => {
  const services = servicesOver(stores);
  layer(services, { buildPerTest: true })(`queues and routing, ${name}`, (it) => {
    const test = <E>(
      label: string,
      run: () => Effect.Effect<void, E, Layer.Success<typeof services>>,
    ) => it.effect(label, (ctx) => Effect.andThen(guard(ctx), Effect.suspend(run)));

    test("gives tickets that come at once to different people", () =>
      Effect.gen(function* () {
        yield* everythingTo({ name: "Help", members: [ana, bo, cy], assignment: "in-turn" });
        const opened = yield* Effect.forEach(["a", "b", "c", "d"], () => open(), {
          concurrency: 1,
        });
        yield* routeOpened;
        const who = yield* Effect.forEach(opened, assigneeOf, { concurrency: 1 });
        expect(Array.dedupe(who)).toHaveLength(3);
        // And the turn is kept for the next.
        const last = yield* open();
        yield* routeOpened;
        const counts = [...who, yield* assigneeOf(last)];
        expect(Array.filter(counts, (id) => id === "cy")).not.toHaveLength(0);
        expect(
          Math.max(...["ana", "bo", "cy"].map((id) => counts.filter((each) => each === id).length)),
        ).toBe(2);
      }).pipe(withCompany, as("ana")));

    test("gives a ticket to whoever has the fewest that are not finished", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        yield* everythingTo({ name: "Help", members: [ana, bo], assignment: "fewest-open" });
        const busy = yield* Effect.forEach(["a", "b"], () => open(), { concurrency: 1 });
        yield* Effect.forEach(busy, ({ id }) => tickets.assign(id, ana), { concurrency: 1 });
        const finished = yield* Effect.forEach(["a", "b", "c"], () => open(), { concurrency: 1 });
        yield* Effect.forEach(
          finished,
          ({ id }) => Effect.andThen(tickets.assign(id, bo), tickets.setStatus(id, "resolved")),
          { concurrency: 1 },
        );
        yield* routeOpened;
        const next = yield* open();
        yield* routeOpened;
        expect(yield* assigneeOf(next)).toBe("bo");
        // Routing leaves with staff what they gave out before it ran.
        expect(yield* Effect.forEach(busy, assigneeOf, { concurrency: 1 })).toEqual(["ana", "ana"]);
      }).pipe(withCompany, as("ana")));

    test("knows a customer's group by their organisation's profile, and then their own", () =>
      Effect.gen(function* () {
        const queues = yield* Queues.Queues;
        const routing = yield* TicketRouting.TicketRouting;
        const profiles = yield* Profiles.Profiles;
        const tickets = yield* Tickets.Tickets;
        const companyId = yield* Tenancy.currentCompany;
        const wholesale = yield* queues.create({ name: "Wholesale" });
        const retail = yield* queues.create({ name: "Retail" });
        const others = yield* queues.create({ name: "Others" });
        yield* routing.configure({
          rules: [
            { name: "W", when: { customerGroups: ["wholesale"] }, queueId: wholesale.id },
            { name: "R", when: { customerGroups: ["retail"] }, queueId: retail.id },
          ],
          defaultQueueId: Option.some(others.id),
        });
        const sam = yield* newPerson("Sam");
        const acme = yield* newOrganisation("Acme");
        yield* profiles.setCustomerProfile(companyId, sam, { group: "retail" });
        yield* profiles.setCustomerProfile(companyId, acme, { group: "wholesale" });
        const own = yield* open({ requesterId: sam });
        const forAcme = yield* open({ requesterId: sam, organisationId: acme });
        // A guest with Sam's address is treated as anybody would be.
        const guest = yield* tickets
          .openAsGuest({ ...request, email: "sam@example.com" })
          .pipe(asForm);
        yield* routeOpened;
        const queueOf = (id: Ticket.TicketId) =>
          Effect.map(tickets.get(id), ({ queueId }) => Option.getOrUndefined(queueId));
        expect(yield* queueOf(own.id)).toBe(retail.id);
        expect(yield* queueOf(forAcme.id)).toBe(wholesale.id);
        expect(yield* queueOf(guest.ticketId)).toBe(others.id);
        expect((yield* tickets.find({ queue: wholesale.id })).items.map(({ id }) => id)).toEqual([
          forAcme.id,
        ]);
      }).pipe(withCompany, as("ana")));

    test("routes a ticket once, and never undoes what staff did", () =>
      Effect.gen(function* () {
        const queues = yield* Queues.Queues;
        const tickets = yield* Tickets.Tickets;
        const help = yield* everythingTo({ name: "Help", members: [bo], assignment: "in-turn" });
        const billing = yield* queues.create({
          name: "Billing",
          members: [ana, cy],
          assignment: "in-turn",
        });
        const moved = yield* open();
        yield* tickets.moveToQueue(moved.id, billing.id);
        const events = yield* routeOpened;
        expect((yield* tickets.get(moved.id)).queueId).toEqual(Option.some(billing.id));
        const routed = yield* open();
        const again = yield* routeOpened;
        yield* takeEvents;
        // The event is delivered twice.
        const subscriber = yield* TicketSubscriber.routeOpened;
        yield* Effect.forEach([...events, ...again], subscriber.handle, { concurrency: 1 });
        expect(yield* takeEvents).toEqual([]);

        // A member of the new queue keeps the ticket; anybody else gives it up.
        expect(yield* assigneeOf(routed)).toBe("bo");
        yield* tickets.moveToQueue(routed.id, billing.id);
        expect(yield* assigneeOf(routed)).toBe("cy");
        const turnsAfter = yield* tickets.moveToQueue(routed.id, billing.id);
        expect(turnsAfter.assignee).toEqual(Option.some(cy));
        const both = yield* queues.create({
          name: "Both",
          members: [ana, cy],
          assignment: "in-turn",
        });
        expect((yield* tickets.moveToQueue(routed.id, both.id)).assignee).toEqual(Option.some(cy));
        // Moving it to the queue it is in took no turn of Billing's.
        const next = yield* open();
        yield* tickets.moveToQueue(next.id, billing.id);
        expect(yield* assigneeOf(next)).toBe("ana");

        // A finished ticket is filed, and given to nobody.
        const done = yield* open();
        yield* tickets.setStatus(done.id, "resolved");
        expect((yield* tickets.moveToQueue(done.id, help.id)).assignee).toEqual(Option.none());
      }).pipe(withCompany, as("ana")));

    test("says which queue and rule, by id alone", () =>
      Effect.gen(function* () {
        const routing = yield* TicketRouting.TicketRouting;
        const help = yield* everythingTo({ name: "Help" });
        const { rules } = yield* routing.configure({
          rules: [{ name: "On the web", when: { channels: ["web"] }, queueId: help.id }],
        });
        const ticket = yield* open();
        yield* takeEvents;
        yield* routeOpened;
        const events = yield* takeEvents;
        expect(events.map(({ type, payload }) => [type, payload])).toEqual([
          [
            TicketEvent.Queued.type,
            { ticketId: ticket.id, from: null, queueId: help.id, ruleId: rules[0]?.id },
          ],
        ]);
      }).pipe(withCompany, as("ana")));

    test("keeps the rules in step with the queues", () =>
      Effect.gen(function* () {
        const queues = yield* Queues.Queues;
        const routing = yield* TicketRouting.TicketRouting;
        const tickets = yield* Tickets.Tickets;
        expect(yield* routing.get).toEqual(Option.none());
        const help = yield* everythingTo({ name: "Help" });
        const spare = yield* queues.create({ name: "Spare", members: [ana, ana] });
        expect(spare.members).toEqual([ana]);

        const codeOf = (effect: ReturnType<typeof routing.configure>) =>
          Effect.map(Effect.flip(effect), (error) => ("code" in error ? error.code : error._tag));
        const inUse = yield* Effect.flip(queues.archive(help.id));
        expect(inUse).toMatchObject({ code: "service.queue-in-use" });
        yield* queues.archive(spare.id);
        const rule = { name: "Spare", when: {}, queueId: spare.id };
        expect(yield* codeOf(routing.configure({ rules: [rule] }))).toBe("service.unknown-queue");
        const elsewhere = yield* withCompany(queues.create({ name: "Another company's" }));
        expect(
          yield* codeOf(routing.configure({ defaultQueueId: Option.some(elsewhere.id) })),
        ).toBe("service.unknown-queue");
        const ticket = yield* open();
        const refusals = yield* Effect.forEach(
          [spare, elsewhere],
          (queue) => Effect.flip(tickets.moveToQueue(ticket.id, queue.id)),
          { concurrency: 1 },
        );
        expect(refusals.every(isInvalid)).toBe(true);

        // A rule that stays keeps its id, and one made up is refused.
        const first = yield* routing.configure({ rules: [{ ...rule, queueId: help.id }] });
        const kept = first.rules.map((each) =>
          Struct.pick(each, ["id", "name", "when", "queueId"]),
        );
        const second = yield* routing.configure({
          rules: [{ ...rule, name: "New", queueId: help.id }, ...kept],
        });
        expect(second.rules[1]?.id).toBe(first.rules[0]?.id);
        expect(second.defaultQueueId).toEqual(Option.some(help.id));
        expect(yield* codeOf(routing.configure({ rules: [...kept, ...kept] }))).toBe(
          "ValidationError",
        );
        const unknown = { ...rule, id: RoutingRules.RuleId.make(help.id), queueId: help.id };
        expect(yield* codeOf(routing.configure({ rules: [unknown] }))).toBe("ValidationError");
        expect(yield* codeOf(routing.configure({ rules: [] }, first.audit.version))).toBe(
          "ConcurrencyConflict",
        );
      }).pipe(withCompany, as("ana")));
  });
};
