import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as CannedResponses from "../../src/service/CannedResponses.ts";
import * as CustomerTickets from "../../src/service/CustomerTickets.ts";
import * as Queues from "../../src/service/Queues.ts";
import * as TicketRouting from "../../src/service/TicketRouting.ts";
import * as TicketAccess from "../../src/service/TicketAccess.ts";
import * as TicketReports from "../../src/service/TicketReports.ts";
import * as TicketTargets from "../../src/service/TicketTargets.ts";
import * as Tickets from "../../src/service/Tickets.ts";
import * as TicketsRpc from "../../src/service/Rpc.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, signIn, tenant, user } from "./Api.fixtures.ts";

const resolver = Layer.succeed(Auth.Authorizer.EntityResolver, {
  resolve: () => Effect.succeed([]),
});

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [
        TicketAccess.actions,
        Queues.actions,
        CannedResponses.actions,
        TicketRouting.actions,
        TicketTargets.actions,
        TicketReports.actions,
      ],
    }),
  }),
).pipe(Layer.provideMerge(resolver));

const services = Layer.mergeAll(
  Layer.effect(
    Queues.Queues,
    Effect.flatMap(implementationOf<Queues.Implementation>("Queues"), Queues.make),
  ),
  Layer.effect(
    CannedResponses.CannedResponses,
    Effect.flatMap(
      implementationOf<CannedResponses.Implementation>("CannedResponses"),
      CannedResponses.make,
    ),
  ),
  Layer.effect(
    TicketRouting.TicketRouting,
    Effect.flatMap(
      implementationOf<TicketRouting.Implementation>("TicketRouting"),
      TicketRouting.make,
    ),
  ),
  Layer.effect(
    TicketTargets.TicketTargets,
    Effect.flatMap(
      implementationOf<TicketTargets.Implementation>("TicketTargets"),
      TicketTargets.make,
    ),
  ),
  TicketReports.layer.pipe(
    Layer.provide(
      Layer.effect(
        TicketReports.TicketReportStore,
        Effect.all(
          {
            targets:
              implementationOf<TicketReports.TicketReportStore["Service"]["targets"]>("Targets"),
            ratings:
              implementationOf<TicketReports.TicketReportStore["Service"]["ratings"]>("Ratings"),
          },
          { concurrency: 1 },
        ),
      ),
    ),
  ),
  Layer.effect(
    Tickets.Tickets,
    Effect.flatMap(implementationOf<Tickets.Implementation>("Tickets"), Tickets.make),
  ),
  Layer.effect(
    CustomerTickets.CustomerTickets,
    Effect.flatMap(
      implementationOf<CustomerTickets.Implementation>("CustomerTickets"),
      (provider) => CustomerTickets.make(provider),
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const inCompany = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
    Tenancy.withTenant(tenant),
  );

/** The method the provider was asked for, or the kind of error that came first. */
const summaryOf = (outcome: string) => outcome.replace(/^: (\w+):[^]*$/, "refused: $1");

const everything = Effect.fnUntraced(function* () {
  const { http, staffRpc, queueRpc, responseRpc, targetRpc, reportRpc, customerRpc } =
    yield* clients;
  const outcomes = yield* callEverything({
    api: HostApi,
    rpcs: TicketsRpc.StaffRpcs.merge(
      TicketsRpc.QueueRpcs,
      TicketsRpc.ResponseRpcs,
      TicketsRpc.TargetRpcs,
      TicketsRpc.ReportRpcs,
      TicketsRpc.CustomerRpcs,
    ),
    clients: {
      http,
      rpc: { ...staffRpc, ...queueRpc, ...responseRpc, ...targetRpc, ...reportRpc, ...customerRpc },
    },
  });

  return { http: Record.map(outcomes.http, summaryOf), rpc: Record.map(outcomes.rpc, summaryOf) };
});

layer(hostOver(services), { buildPerTest: true })("tickets over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything();
      expect({ ...rpc, ...http }).toMatchInlineSnapshot(`
        {
          "canned-responses.response.archive": "CannedResponses.archive",
          "canned-responses.response.create": "CannedResponses.create",
          "canned-responses.response.draft": "CannedResponses.draft",
          "canned-responses.response.get": "CannedResponses.get",
          "canned-responses.response.list": "CannedResponses.find",
          "canned-responses.response.restore": "CannedResponses.restore",
          "canned-responses.response.update": "CannedResponses.update",
          "customer-tickets.attachment.get": "CustomerTickets.attachment",
          "customer-tickets.message.list": "CustomerTickets.messages",
          "customer-tickets.ticket.get": "CustomerTickets.get",
          "customer-tickets.ticket.list": "CustomerTickets.find",
          "customer-tickets.ticket.open": "CustomerTickets.open",
          "customer-tickets.ticket.open-as-guest": "Tickets.openAsGuest",
          "customer-tickets.ticket.rate": "CustomerTickets.rate",
          "customer-tickets.ticket.reply": "CustomerTickets.reply",
          "ticket-queues.queue.archive": "Queues.archive",
          "ticket-queues.queue.create": "Queues.create",
          "ticket-queues.queue.get": "Queues.get",
          "ticket-queues.queue.list": "Queues.find",
          "ticket-queues.queue.restore": "Queues.restore",
          "ticket-queues.queue.update": "Queues.update",
          "ticket-queues.routing.configure": "TicketRouting.configure",
          "ticket-queues.routing.get": "TicketRouting.get",
          "ticket-reports.ratings.query": "Ratings.rows",
          "ticket-reports.targets.query": "Targets.rows",
          "ticket-targets.target.announce-due": "TicketTargets.announceDue",
          "ticket-targets.target.apply-to-open": "TicketTargets.applyToOpen",
          "ticket-targets.target.configure": "TicketTargets.configure",
          "ticket-targets.target.get": "TicketTargets.get",
          "tickets.attachment.get": "Tickets.attachment",
          "tickets.message.list": "Tickets.messages",
          "tickets.ticket.add-internal-note": "Tickets.addInternalNote",
          "tickets.ticket.assign": "Tickets.assign",
          "tickets.ticket.get": "Tickets.get",
          "tickets.ticket.link-article": "Tickets.linkArticle",
          "tickets.ticket.link-record": "Tickets.linkRecord",
          "tickets.ticket.link-requester": "Tickets.linkRequester",
          "tickets.ticket.link-verified-guest": "Tickets.linkVerifiedGuest",
          "tickets.ticket.list": "Tickets.find",
          "tickets.ticket.move-to-queue": "Tickets.moveToQueue",
          "tickets.ticket.open": "Tickets.open",
          "tickets.ticket.rate-as-requester": "Tickets.rateAsRequester",
          "tickets.ticket.reply": "Tickets.reply",
          "tickets.ticket.reply-as-requester": "Tickets.replyAsRequester",
          "tickets.ticket.set-status": "Tickets.setStatus",
          "tickets.ticket.suggest-requesters": "Tickets.suggestRequesters",
          "tickets.ticket.unassign": "Tickets.unassign",
          "tickets.ticket.unlink-record": "Tickets.unlinkRecord",
          "tickets.ticket.update": "Tickets.update",
        }
      `);
      expect(Record.difference(rpc, http)).toMatchInlineSnapshot(`
        {
          "customer-tickets.attachment.get": "CustomerTickets.attachment",
          "tickets.attachment.get": "Tickets.attachment",
        }
      `);
      // The sampled reply over RPC brings files of a type that staff may not send.
      expect(Record.filter(rpc, (method, name) => name in http && http[name] !== method)).toEqual({
        "tickets.ticket.reply": "refused: ValidationError",
      });
    }).pipe(inCompany),
  );

  it.effect("tells a customer nothing of a ticket they may not see", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything();
      expect(Record.filter({ ...rpc, ...http }, (outcome) => outcome !== "refused: Forbidden"))
        .toMatchInlineSnapshot(`
          {
            "customer-tickets.attachment.get": "refused: NotFound",
            "customer-tickets.message.list": "refused: NotFound",
            "customer-tickets.ticket.get": "refused: NotFound",
            "customer-tickets.ticket.list": "CustomerTickets.find",
            "customer-tickets.ticket.rate": "refused: NotFound",
            "customer-tickets.ticket.reply": "refused: NotFound",
          }
        `);
    }).pipe(inCompany),
  );

  it.effect("asks for a customer's tickets with what the policies let them see", () =>
    Effect.gen(function* () {
      const asked = yield* Ref.make<ReadonlyArray<CustomerTickets.VisibleQuery>>([]);
      const nothing = yield* implementationOf<CustomerTickets.Implementation>("CustomerTickets");
      const { find } = yield* CustomerTickets.make({
        open: nothing.open,
        get: nothing.get,
        messages: nothing.messages,
        attachment: nothing.attachment,
        reply: nothing.reply,
        rate: nothing.rate,
        find: (query) =>
          Effect.as(Ref.set(asked, [query]), {
            items: [],
            nextCursor: Option.none(),
          }),
      });
      yield* find({ status: ["open"] }).pipe(
        Authorization.withActor(),
        Auth.Authorizer.CurrentPrincipal.provide(user("lee")),
      );
      // Lee's account is linked to nobody.
      expect(yield* Ref.get(asked)).toEqual([{ status: ["open"], visibleTo: Auth.ReadScope.deny }]);
    }).pipe(inCompany),
  );
});
