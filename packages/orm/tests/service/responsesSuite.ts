/** Integration: canned responses and ratings, from their commands to the report, on SQLite, on D1's batch commit and on Postgres. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as TestClock from "effect/testing/TestClock";
import {
  as,
  asForm,
  newOrganisation,
  newPerson,
  otherTenant,
  report,
  request,
  servicesOver,
  takeEvents,
  withCompany,
} from "./fixtures.ts";
import type { Storage } from "./ticketsSuite.ts";

const article = new Ticket.ArticleRef({
  source: "pulpit",
  type: "help-article",
  id: "reset-password",
  locale: Option.none(),
});

const greeting = { name: "Greeting", body: "Hi {{requesterName}}, this is {{ticketNumber}}." };

/** Registers every case over one storage, each with a store of its own. */
export const responsesSuite = <Failure>({
  name,
  stores,
  guard = () => Effect.void,
}: Storage<Failure>): void => {
  const services = servicesOver(stores);
  layer(services, { buildPerTest: true })(`canned responses and ratings, ${name}`, (it) => {
    const test = <E>(
      label: string,
      run: () => Effect.Effect<void, E, Layer.Success<typeof services>>,
    ) => it.effect(label, (ctx) => Effect.andThen(guard(ctx), Effect.suspend(run)));

    test("a response is a reply that staff may change, filled in for a ticket", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const responses = yield* CannedResponses.CannedResponses;
        const { id } = yield* responses.create({ ...greeting, articles: [article] });
        const sam = yield* newPerson("Sam");
        const ticket = yield* tickets.open({ ...request, requesterId: sam, channel: "web" });
        const draft = yield* responses.draft(id, { ticketId: ticket.id });
        expect(draft.body).toBe("Hi Sam, this is T-0001.");
        yield* tickets.reply(ticket.id, { body: `${draft.body} Bye.`, articles: draft.articles });
        expect((yield* tickets.get(ticket.id)).articles).toMatchObject([
          { article, relation: "sent-by-agent" },
        ]);
        // The party that was merged into another is called what the other is.
        const samantha = yield* newPerson("Samantha");
        yield* (yield* Parties.Parties).merge(samantha, [sam]);
        expect((yield* responses.draft(id, { ticketId: ticket.id })).body).toContain("Samantha");

        const { ticketId } = yield* tickets
          .openAsGuest({ ...request, email: "pat@example.com" })
          .pipe(asForm);
        expect(yield* Effect.flip(responses.draft(id, { ticketId }))).toMatchObject({
          _tag: "ValidationError",
          issues: [{ path: ["requesterName"] }],
        });
        expect((yield* responses.draft(id, { ticketId, requesterName: "Pat" })).body).toBe(
          "Hi Pat, this is T-0002.",
        );
        yield* responses.archive(id);
        expect(yield* Effect.flip(responses.draft(id, { ticketId }))).toMatchObject({
          _tag: "InvalidTransition",
          command: "draft",
        });
      }).pipe(withCompany, as("ana")));

    test("a response is for its company's queues, or for all of them", () =>
      Effect.gen(function* () {
        const responses = yield* CannedResponses.CannedResponses;
        const queues = yield* Queues.Queues;
        const billing = yield* queues.create({ name: "Billing" });
        const repairs = yield* queues.create({ name: "Repairs" });
        yield* responses.create({ ...greeting, name: "A. Any" });
        const refund = yield* responses.create({
          name: "B. Refund",
          body: "It is on its way.",
          queueIds: [billing.id, billing.id],
        });
        expect(refund.queueIds).toEqual([billing.id]);
        const names = (query: Parameters<typeof responses.find>[0]) =>
          Effect.map(responses.find({ sort: [{ field: "name" }], ...query }), ({ items }) =>
            Array.map(items, (each) => each.name),
          );
        expect(yield* names({})).toEqual(["A. Any", "B. Refund"]);
        expect(yield* names({ queue: billing.id })).toEqual(["A. Any", "B. Refund"]);
        expect(yield* names({ queue: repairs.id })).toEqual(["A. Any"]);
        expect(yield* names({ queue: billing.id, search: "refund" })).toEqual(["B. Refund"]);
        expect(yield* names({ queue: billing.id }).pipe(as("ana", otherTenant))).toEqual([]);

        yield* queues.archive(repairs.id);
        expect(
          yield* Effect.flip(responses.update(refund.id, { queueIds: [repairs.id] })),
        ).toMatchObject({ code: "service.unknown-queue" });
        yield* responses.update(refund.id, { queueIds: [] });
        expect(yield* names({ queue: repairs.id })).toEqual(["A. Any", "B. Refund"]);
        // Another company of the tenant has its own.
        const { ticketId } = yield* (yield* Tickets.Tickets)
          .openAsGuest({ ...request, email: "pat@example.com" })
          .pipe(asForm, withCompany);
        expect(yield* Effect.flip(responses.draft(refund.id, { ticketId }))).toMatchObject({
          _tag: "NotFound",
        });
      }).pipe(withCompany, as("ana")));

    test("only the requester rates a ticket, once it is resolved and until it is closed", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        const parties = yield* Parties.Parties;
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const sam = yield* newPerson("Sam", "sam");
        const kim = yield* newPerson("Kim", "kim");
        yield* newPerson("Alex", "alex");
        yield* Effect.forEach(
          [sam, kim],
          (id) => parties.relate(id, { kind: "contact-of", partyId: acme, role: "manager" }),
          { concurrency: 1 },
        );
        const { id } = yield* customers.open({ ...request, organisationId: acme }).pipe(as("sam"));
        const rate = (user: string, input: Ticket.RatingInput) =>
          customers.rate(id, input).pipe(as(user));
        const refusal = (user: string) =>
          Effect.map(Effect.flip(rate(user, { score: 1 })), ({ _tag }) => _tag);
        expect(yield* refusal("sam")).toBe("InvalidTransition");
        yield* tickets.setStatus(id, "resolved");
        // Kim manages the organisation and sees the ticket; Alex does not.
        yield* customers.get(id).pipe(as("kim"));
        expect(yield* refusal("kim")).toBe("Forbidden");
        expect(yield* refusal("alex")).toBe("NotFound");

        yield* takeEvents;
        const rated = yield* rate("sam", { score: 2, comment: "Slow" });
        expect(rated.rating).toMatchObject({ value: { score: 2, comment: Option.some("Slow") } });
        yield* rate("sam", { score: 2, comment: "Slow" });
        const better = yield* rate("sam", { score: 5 });
        expect(better.rating).toMatchObject({ value: { score: 5, comment: Option.none() } });
        expect(Array.map(yield* takeEvents, ({ type }) => type)).toEqual([
          "service.ticket.rated",
          "service.ticket.rated",
        ]);
        yield* tickets.setStatus(id, "closed");
        expect(yield* refusal("sam")).toBe("InvalidTransition");
      }).pipe(withCompany, as("ana")));

    test("ratings are counted by day and queue, the same when they are written again", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const companyId = yield* Tenancy.currentCompany;
        const reports = yield* TicketReports.TicketReports;
        const billing = yield* (yield* Queues.Queues).create({ name: "Billing" });
        const ratedAs = Effect.fnUntraced(function* (score: Ticket.Score) {
          const { ticketId } = yield* tickets
            .openAsGuest({ ...request, email: "pat@example.com" })
            .pipe(asForm);
          yield* tickets.setStatus(ticketId, "resolved");
          yield* tickets.rateAsRequester(ticketId, { score });

          return ticketId;
        });
        const first = yield* ratedAs(3);
        yield* ratedAs(4);
        const moved = yield* ratedAs(5);
        yield* report();
        // The queue it is in now, and the last that was given, count.
        yield* tickets.moveToQueue(moved, billing.id);
        yield* TestClock.adjust("1 minute");
        yield* tickets.rateAsRequester(first, { score: 1, comment: "It broke again" });
        yield* report();
        const rows = Effect.map(
          reports.ratings({
            companyId,
            dimensions: ["day", "queue"],
            measures: ["ratings", "total"],
          }),
          ({ items }) =>
            Array.sort(
              Array.map(
                items,
                ({ day, queue, ratings, total }) =>
                  `${day} ${queue === billing.id ? "billing" : queue} ${ratings} ${BigDecimal.format(total)}`,
              ),
              Order.String,
            ),
        );
        const expected = ["1970-01-01 billing 1 5", "1970-01-01 none 2 5"];
        expect(yield* rows).toEqual(expected);
        expect(yield* TicketReports.rebuildRatings(companyId)).toBe(3);
        expect(yield* rows).toEqual(expected);
      }).pipe(withCompany, as("ana")));
  });
};
