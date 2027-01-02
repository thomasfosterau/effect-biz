import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Actor from "../../src/Actor.ts";
import * as Audit from "../../src/Audit.ts";
import * as Authorization from "../../src/Authorization.ts";
import type * as BizError from "../../src/BizError.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import type * as Activity from "../../src/crm/Activity.ts";
import type * as Lead from "../../src/crm/Lead.ts";
import type * as Opportunity from "../../src/crm/Opportunity.ts";
import * as Activities from "../../src/crm/Activities.ts";
import * as Consents from "../../src/crm/Consents.ts";
import * as Leads from "../../src/crm/Leads.ts";
import * as Opportunities from "../../src/crm/Opportunities.ts";
import * as Pipelines from "../../src/crm/Pipelines.ts";
import * as Segments from "../../src/crm/Segments.ts";
import * as Timeline from "../../src/crm/Timeline.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Page from "../../src/Page.ts";
import * as Parties from "../../src/party/Parties.ts";
import * as Party from "../../src/party/Party.ts";
import * as PartyRepository from "../../src/party/PartyRepository.ts";
import * as TimelineSource from "../../src/party/TimelineSource.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { callEverything, implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, tenant, user } from "./Api.fixtures.ts";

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
        Activities.actions,
        Consents.actions,
        Leads.actions,
        Opportunities.actions,
        Parties.actions,
        Pipelines.actions,
        Segments.actions,
        Timeline.actions,
      ],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    Activities.Activities,
    Effect.flatMap(
      implementationOf<Activities.Implementation>("Activities", ["raiseReminders"]),
      Activities.make,
    ),
  ),
  Layer.effect(
    Consents.Consents,
    Effect.flatMap(implementationOf<Consents.Implementation>("Consents"), Consents.make),
  ),
  Layer.effect(
    Leads.Leads,
    Effect.flatMap(implementationOf<Leads.Implementation>("Leads"), Leads.make),
  ),
  Layer.effect(
    Opportunities.Opportunities,
    Effect.flatMap(
      implementationOf<Opportunities.Implementation>("Opportunities"),
      Opportunities.make,
    ),
  ),
  Layer.effect(
    Pipelines.Pipelines,
    Effect.flatMap(implementationOf<Pipelines.Implementation>("Pipelines"), Pipelines.make),
  ),
  Layer.effect(
    Segments.Segments,
    Effect.flatMap(implementationOf<Segments.Implementation>("Segments"), Segments.make),
  ),
  // The timeline has no provider: it is this module's own, over sources.
  Layer.effect(Timeline.Timeline, implementationOf<Timeline.Service>("Timeline")),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const inCompany = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
    Tenancy.withTenant(tenant),
  );

const midnight = DateTime.makeUnsafe("2026-03-01T00:00:00Z");
const hour = (hours: number) => DateTime.add(midnight, { hours });
const partyId = (last: number) => Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);

type Query = Activity.ActivityQuery | Lead.LeadQuery | Opportunity.OpportunityQuery;

/** The queries that the lists were asked for. */
class Asked extends Context.Service<Asked, Ref.Ref<ReadonlyArray<Query>>>()("test/crm/Asked") {}

/** The services, whose lists note what they were asked and find nothing. */
const asking = Layer.effectContext(
  Effect.gen(function* () {
    const asked = yield* Ref.make<ReadonlyArray<Query>>([]);

    const find = (query: Query) =>
      Effect.as(Ref.update(asked, Array.append(query)), { items: [], nextCursor: Option.none() });
    return Context.mergeAll(
      yield* Effect.context<
        | Activities.Activities
        | Consents.Consents
        | Leads.Leads
        | Opportunities.Opportunities
        | Pipelines.Pipelines
        | Segments.Segments
        | Timeline.Timeline
      >(),
      Context.make(Asked, asked),
      Context.make(Leads.Leads, { ...(yield* Leads.Leads), find }),
      Context.make(Activities.Activities, { ...(yield* Activities.Activities), find }),
      Context.make(Opportunities.Opportunities, { ...(yield* Opportunities.Opportunities), find }),
    );
  }),
).pipe(Layer.provide(services));

/** The method the provider was asked for, or the kind of error that came first. */
const summaryOf = (outcome: string) =>
  outcome
    .replace(/^: (\w+):[^]*$/, "refused: $1")
    // The stand-in answers with what the wire shows, which some answers are not read from.
    .replace(/^(\w+\.\w+): [^]*$/, "$1");

const everything = Effect.fnUntraced(function* () {
  const outcomes = yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });

  return { http: Record.map(outcomes.http, summaryOf), rpc: Record.map(outcomes.rpc, summaryOf) };
});

layer(hostOver(services), { buildPerTest: true })("the CRM over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything();
      expect({ ...rpc, ...http }).toMatchInlineSnapshot(`
        {
          "activities.activity.archive": "Activities.archive",
          "activities.activity.cancel": "Activities.cancel",
          "activities.activity.complete": "Activities.complete",
          "activities.activity.get": "Activities.get",
          "activities.activity.list": "Activities.find",
          "activities.activity.log": "Activities.log",
          "activities.activity.plan": "Activities.plan",
          "activities.activity.reopen": "Activities.reopen",
          "activities.activity.restore": "Activities.restore",
          "activities.activity.update": "Activities.update",
          "activities.timeline.for-party": "Timeline.forParty",
          "lead-forms.lead.capture": "refused: ValidationError",
          "leads.lead.assign": "Leads.assign",
          "leads.lead.convert": "Leads.convert",
          "leads.lead.create": "Leads.create",
          "leads.lead.disqualify": "Leads.disqualify",
          "leads.lead.find-duplicates": "Leads.findDuplicates",
          "leads.lead.get": "Leads.get",
          "leads.lead.list": "Leads.find",
          "leads.lead.rescore": "Leads.rescore",
          "leads.lead.set-status": "Leads.setStatus",
          "leads.lead.unassign": "Leads.unassign",
          "leads.lead.update": "Leads.update",
          "marketing.consent.for-party": "Consents.forParty",
          "marketing.consent.grant": "Consents.grant",
          "marketing.consent.granted": "Consents.granted",
          "marketing.consent.import": "Consents.importChanges",
          "marketing.consent.unsubscribe": "Consents.unsubscribe",
          "marketing.segment.add-members": "Segments.addMembers",
          "marketing.segment.archive": "Segments.archive",
          "marketing.segment.create": "Segments.create",
          "marketing.segment.evaluate": "Segments.evaluate",
          "marketing.segment.get": "Segments.get",
          "marketing.segment.list": "Segments.find",
          "marketing.segment.preview": "Segments.preview",
          "marketing.segment.remove-members": "Segments.removeMembers",
          "marketing.segment.restore": "Segments.restore",
          "marketing.segment.update": "Segments.update",
          "opportunities.opportunity.archive": "Opportunities.archive",
          "opportunities.opportunity.convert-lead": "Opportunities.convertLead",
          "opportunities.opportunity.create": "Opportunities.create",
          "opportunities.opportunity.find-rotting": "Opportunities.findRotting",
          "opportunities.opportunity.forecast": "Opportunities.forecast",
          "opportunities.opportunity.get": "Opportunities.get",
          "opportunities.opportunity.list": "Opportunities.find",
          "opportunities.opportunity.lose": "Opportunities.lose",
          "opportunities.opportunity.metrics": "Opportunities.metrics",
          "opportunities.opportunity.move": "Opportunities.move",
          "opportunities.opportunity.reopen": "Opportunities.reopen",
          "opportunities.opportunity.restore": "Opportunities.restore",
          "opportunities.opportunity.update": "Opportunities.update",
          "opportunities.opportunity.win": "Opportunities.win",
          "opportunities.pipeline.archive": "Pipelines.archive",
          "opportunities.pipeline.create": "Pipelines.create",
          "opportunities.pipeline.get": "Pipelines.get",
          "opportunities.pipeline.list": "Pipelines.find",
          "opportunities.pipeline.restore": "Pipelines.restore",
          "opportunities.pipeline.update": "Pipelines.update",
        }
      `);
      // The sampled enquiry over HTTP says nothing to know its lead by.
      expect(Record.filter(rpc, (method, name) => name in http && http[name] !== method)).toEqual({
        "lead-forms.lead.capture": "Leads.capture",
      });
    }).pipe(inCompany),
  );

  it.effect("asks for nothing that the policies refuse", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything();
      expect(Record.filter({ ...rpc, ...http }, (outcome) => outcome !== "refused: Forbidden"))
        .toMatchInlineSnapshot(`
        {
          "activities.timeline.for-party": "Timeline.forParty",
          "lead-forms.lead.capture": "refused: ValidationError",
        }
      `);
    }).pipe(inCompany),
  );
});

layer(hostOver(asking), { buildPerTest: true })("a list over HTTP", (it) => {
  it.effect("asks for all that its URL says", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http } = yield* clients;
      yield* http.leads["lead.list"]({
        query: { ownerType: "User", ownerId: "lee", partyId: partyId(1) },
      });
      yield* http.activities["activity.list"]({
        query: {
          partyId: partyId(1),
          assigneeType: "User",
          assigneeId: "lee",
          relatedType: "Ticket",
          relatedId: "t1",
          relatedSystem: "zendesk",
          dueBefore: hour(1),
        },
      });
      yield* http.opportunities["opportunity.list"]({
        query: {
          ownerType: "User",
          ownerId: "lee",
          closingFrom: CalendarDate.CalendarDate.make("2026-03-01"),
          closingTo: CalendarDate.CalendarDate.make("2026-03-31"),
        },
      });
      const lee = { type: "User", id: "lee" };
      expect(yield* Ref.get(yield* Asked)).toMatchObject([
        { owner: lee, party: partyId(1) },
        {
          partyIds: [partyId(1)],
          assignee: lee,
          relatedTo: { type: "Ticket", id: "t1", system: "zendesk" },
          dueBefore: hour(1),
        },
        { owners: [lee], closing: { from: "2026-03-01", to: "2026-03-31" } },
      ]);
    }).pipe(inCompany),
  );
});

const entry = (id: string, hours: number) =>
  new TimelineSource.TimelineEntry({
    id,
    type: "example.happened",
    at: hour(hours),
    title: id,
    detail: Option.none(),
    record: Option.none(),
  });

/** A stored party, merged into another when one is given. */
const newParty = Effect.fnUntraced(function* (id: Party.PartyId, mergedInto?: Party.PartyId) {
  const parties = yield* PartyRepository.PartyRepository;
  const row = new Party.Party({
    ...fieldsOf(yield* sampleOf(Party.Party)),
    id,
    mergedInto: Option.fromUndefinedOr(mergedInto),
    audit: yield* Audit.created,
  });
  yield* parties.insert(row);
});

const asAna = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(Auth.Authorizer.CurrentPrincipal.provide(user("ana")), inCompany);

layer(Layer.merge(PartyRepository.layerMemory, authorizer), { buildPerTest: true })(
  "a timeline over any sources",
  (it) => {
    it.effect("puts them in one order, and a page starts where the last one ended", () =>
      Effect.gen(function* () {
        yield* newParty(partyId(1));
        yield* newParty(partyId(2), partyId(1));
        yield* newParty(partyId(3), partyId(2));
        const asked = yield* Ref.make(HashSet.empty<Party.PartyId>());
        const { forParty } = yield* Timeline.make([
          TimelineSource.fromEntries("sales", (id) =>
            Effect.as(
              Ref.update(asked, HashSet.add(id)),
              id === partyId(3) ? [entry("o1", 3), entry("o2", 3), entry("q1", 1)] : [],
            ),
          ),
          TimelineSource.fromEntries("billing", (id) =>
            Effect.succeed(
              id === partyId(1) ? [entry("i2", 5), entry("i1", 3), entry("p1", 3)] : [],
            ),
          ),
        ]);
        const from = (
          limit: number,
          cursor?: Page.Cursor,
        ): Effect.Effect<ReadonlyArray<string>, BizError.BizError, Parties.CallContext> =>
          Effect.gen(function* () {
            const { items, nextCursor } = yield* forParty(
              partyId(3),
              {},
              { limit, ...(cursor !== undefined && { cursor }) },
            );
            const later = yield* Option.match(nextCursor, {
              onNone: () => Effect.succeed([]),
              onSome: (next) => from(limit, next),
            });

            return Array.appendAll(
              Array.map(items, ({ id }) => id),
              later,
            );
          });
        const inOrder = ["i2", "i1", "p1", "o1", "o2", "q1"];
        expect(yield* from(10)).toEqual(inOrder);
        expect(
          yield* Effect.forEach([1, 2, 3, 4, 5], (limit) => from(limit), { concurrency: 1 }),
        ).toEqual(Array.makeBy(5, () => inOrder));
        // Whoever was merged into the party counts, however many merges ago.
        expect(globalThis.Array.from(yield* Ref.get(asked)).toSorted()).toEqual([
          partyId(1),
          partyId(2),
          partyId(3),
        ]);
        const invalid = yield* Effect.flip(
          forParty(partyId(1), {}, { cursor: Page.Cursor.make("nonsense") }),
        );
        expect(invalid._tag).toBe("ValidationError");
      }).pipe(asAna, Actor.withActor(Actor.system("test"))),
    );

    it.effect("dies when two sources share a name", () =>
      Effect.gen(function* () {
        const source = TimelineSource.fromEntries("sales", () => Effect.succeed([]));
        const exit = yield* Effect.exit(Timeline.make([source, source]));
        expect(exit).toMatchObject({ _tag: "Failure" });
        expect(String(exit)).toContain("share a name: sales, sales");
      }),
    );
  },
);
