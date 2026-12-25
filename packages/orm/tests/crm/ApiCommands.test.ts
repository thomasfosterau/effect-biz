/** The commands the flows of `Api.test.ts` pass by, on each surface: each reaches its own, at the version it names. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { clients, host, signIn, user } from "./Api.fixtures.ts";
import { as, hour, organisation } from "./fixtures.ts";

const headers = {};
const lee: Party.Account = { type: "User", id: "lee" };
const at = (version: number) => ({ payload: { meta: { version } } });

const newParty = Effect.fnUntraced(function* (name: string) {
  const parties = yield* Parties.Parties;

  return (yield* parties.create({ details: organisation(name) })).id;
});

const pipelineInput = {
  name: "Renewals",
  stages: [
    {
      name: "Due",
      probability: new Percentage.Percentage({ value: Decimal.make("60") }),
      rotsAfterDays: 7,
    },
  ],
} as const;

const enquiry = { organisationName: "Acme", phone: "+61 3 9999 0000", source: "referral" } as const;

/** Runs calls in order, and gives what each answers. */
const inOrder = <A, E, R>(calls: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.all(calls, { concurrency: 1 });

layer(host, { buildPerTest: true })("each command over HTTP", (it) => {
  it.effect("works a lead", () =>
    Effect.gen(function* () {
      const { leads } = (yield* clients).http;
      yield* signIn(user("ana"));
      const { data } = yield* leads["lead.create"]({
        headers,
        payload: { data: { type: "leads", attributes: { ...enquiry, owner: lee } } },
      });
      const { data: twin } = yield* leads["lead.create"]({
        headers,
        payload: { data: { type: "leads", attributes: enquiry } },
      });
      const params = { id: data.id };
      const set = (status: "contacted" | "new", version: number) =>
        leads["lead.set-status"]({ params, payload: { meta: { status, version } } });
      const steps = yield* inOrder([
        leads["lead.update"]({
          params,
          payload: {
            data: {
              type: "leads",
              id: data.id,
              attributes: { organisationName: Option.some("Acme Pty Ltd") },
              meta: { version: 1 },
            },
          },
        }),
        leads["lead.unassign"]({ params, ...at(2) }),
        set("contacted", 3),
        leads["lead.disqualify"]({
          params,
          payload: { meta: { reason: "no-budget", version: 4 } },
        }),
        set("new", 5),
      ]);
      expect(
        Array.map(steps, (step) => [step.data.attributes.status, step.data.meta?.version]),
      ).toEqual([
        ["new", 2],
        ["new", 3],
        ["contacted", 4],
        ["disqualified", 5],
        ["new", 6],
      ]);
      const rescored = yield* leads["lead.rescore"]({ params });
      expect(rescored.data.attributes.score).toBe(data.attributes.score);
      const alike = yield* leads["lead.find-duplicates"]({ params });
      expect(Array.map(alike.data, ({ id }) => id)).toEqual([twin.id]);

      const { data: converted } = yield* leads["lead.convert"]({
        headers,
        params,
        payload: { meta: { version: 6 } },
      });
      const { partyId } = yield* Effect.fromOption(converted.attributes.conversion);
      const listed = yield* leads["lead.list"]({ query: { partyId } });
      expect(Array.map(listed.data, ({ id }) => id)).toEqual([data.id]);
    }).pipe(as("ana")),
  );

  it.effect("keeps a segment, and says who has agreed", () =>
    Effect.gen(function* () {
      const { marketing } = (yield* clients).http;
      yield* signIn(user("ana"));
      const [acme, beta] = [yield* newParty("Acme"), yield* newParty("Beta")];
      yield* marketing["consent.grant"]({
        params: { id: acme },
        payload: { meta: { channel: "post", basis: "express", source: "phone-call" } },
      });
      const consents = yield* marketing["consent.for-party"]({ params: { id: acme }, query: {} });
      expect(Array.map(consents.data, ({ attributes }) => attributes.channel)).toEqual(["post"]);
      const granted = yield* marketing["consent.granted"]({
        payload: { meta: { partyIds: [acme, beta], channel: "post" } },
      });
      expect(granted.meta.partyIds).toEqual([acme]);

      const { data } = yield* marketing["segment.create"]({
        headers,
        payload: { data: { type: "segments", attributes: { name: "Guests" } } },
      });
      const params = { id: data.id };
      const members = (partyIds: Array.NonEmptyReadonlyArray<Party.PartyId>, version: number) => ({
        params,
        payload: { meta: { partyIds, version } },
      });
      const steps = yield* inOrder([
        marketing["segment.add-members"](members([acme, beta], 1)),
        marketing["segment.remove-members"](members([acme], 2)),
        marketing["segment.update"]({
          params,
          payload: {
            data: {
              type: "segments",
              id: data.id,
              attributes: { name: "Speakers" },
              meta: { version: 3 },
            },
          },
        }),
        marketing["segment.archive"]({ params, ...at(4) }),
        marketing["segment.restore"]({ params, ...at(5) }),
      ]);
      expect(Array.map(steps, (step) => step.data.meta?.version)).toEqual([2, 3, 4, 5, 6]);
      const read = yield* marketing["segment.get"]({ params, query: {} });
      const named = yield* marketing["segment.list"]({
        query: { filter: Filter.eq("name", "Speakers") },
      });
      expect(named.data).toEqual([read.data]);
      const parties = yield* marketing["segment.evaluate"]({ params, query: {} });
      expect(Array.map(parties.data, ({ id }) => id)).toEqual([beta]);
    }).pipe(as("ana")),
  );

  it.effect("carries out an activity", () =>
    Effect.gen(function* () {
      const { activities } = (yield* clients).http;
      yield* signIn(user("ana"));
      const about = { type: "Quote", id: "q1" };
      const { data } = yield* activities["activity.plan"]({
        headers,
        payload: {
          meta: { type: "task", subject: "Follow up", dueAt: hour(1), relatedTo: [about] },
        },
      });
      const params = { id: data.id };
      const due = (dueBefore: DateTime.Utc) =>
        Effect.map(
          activities["activity.list"]({
            query: { relatedType: about.type, relatedId: about.id, dueBefore },
          }),
          (found) => Array.map(found.data, ({ id }) => id),
        );
      expect(yield* inOrder([due(hour(2)), due(hour(0))])).toEqual([[data.id], []]);
      const steps = yield* inOrder([
        activities["activity.update"]({
          params,
          payload: {
            data: {
              type: "activities",
              id: data.id,
              attributes: { activityType: "call" },
              meta: { version: 1 },
            },
          },
        }),
        activities["activity.complete"]({
          params,
          payload: { meta: { body: "No answer", version: 2 } },
        }),
        activities["activity.reopen"]({ params, ...at(3) }),
        activities["activity.cancel"]({ params, ...at(4) }),
        activities["activity.archive"]({ params, ...at(5) }),
        activities["activity.restore"]({ params, ...at(6) }),
      ]);
      expect(Array.map(steps, (step) => step.data.attributes.status)).toEqual([
        "planned",
        "done",
        "planned",
        "cancelled",
        "cancelled",
        "cancelled",
      ]);
      const read = yield* activities["activity.get"]({ params, query: {} });
      expect(read.data.attributes.activityType).toBe("call");
    }).pipe(as("ana")),
  );

  it.effect("keeps a pipeline, and an opportunity in it", () =>
    Effect.gen(function* () {
      const { opportunities } = (yield* clients).http;
      yield* signIn(user("ana"));
      const partyId = yield* newParty("Acme");
      const { data: pipeline } = yield* opportunities["pipeline.create"]({
        headers,
        payload: { data: { type: "pipelines", attributes: pipelineInput } },
      });
      const { data } = yield* opportunities["opportunity.create"]({
        headers,
        payload: {
          data: {
            type: "opportunities",
            attributes: { name: "Chairs", pipelineId: pipeline.id, partyId, owner: lee },
          },
        },
      });
      const params = { id: data.id };
      const steps = yield* inOrder([
        opportunities["opportunity.update"]({
          params,
          payload: {
            data: {
              type: "opportunities",
              id: data.id,
              attributes: { name: "Tables" },
              meta: { version: 1 },
            },
          },
        }),
        opportunities["opportunity.lose"]({
          params,
          payload: { meta: { reason: "price", version: 2 } },
        }),
        opportunities["opportunity.reopen"]({ params, ...at(3) }),
        opportunities["opportunity.archive"]({ params, ...at(4) }),
        opportunities["opportunity.restore"]({ params, ...at(5) }),
      ]);
      expect(Array.map(steps, (step) => step.data.attributes.status)).toEqual([
        "open",
        "lost",
        "open",
        "open",
        "open",
      ]);
      const read = yield* opportunities["opportunity.get"]({ params, query: {} });
      const lees = yield* opportunities["opportunity.list"]({
        query: { ownerType: "User", ownerId: "lee" },
      });
      const searched = yield* opportunities["opportunity.search"]({
        payload: { meta: { query: {}, page: {}, holding: { owners: [lee] } } },
      });
      const closing = yield* opportunities["opportunity.list"]({
        query: { closingFrom: CalendarDate.CalendarDate.make("2026-01-01") },
      });
      const rotting = yield* opportunities["opportunity.find-rotting"]({
        params: { id: pipeline.id },
        query: {},
      });
      expect([lees.data, searched.data]).toEqual([[read.data], [read.data]]);
      expect([closing.data, rotting.data]).toEqual([[], []]);

      const ofPipeline = { params: { id: pipeline.id } };
      const kept = yield* inOrder([
        opportunities["pipeline.update"]({
          ...ofPipeline,
          payload: {
            data: {
              type: "pipelines",
              id: pipeline.id,
              attributes: { name: "Contracts" },
              meta: { version: 1 },
            },
          },
        }),
        opportunities["pipeline.archive"]({ ...ofPipeline, ...at(2) }),
        opportunities["pipeline.restore"]({ ...ofPipeline, ...at(3) }),
        opportunities["pipeline.get"]({ ...ofPipeline, query: {} }),
      ]);
      expect(Array.map(kept, (step) => step.data.meta?.version)).toEqual([2, 3, 4, 4]);
      const named = yield* opportunities["pipeline.list"]({
        query: { filter: Filter.eq("name", "Contracts") },
      });
      expect(Array.map(named.data, ({ id }) => id)).toEqual([pipeline.id]);
    }).pipe(as("ana")),
  );
});

layer(host, { buildPerTest: true })("each command over RPC", (it) => {
  it.effect("works a lead", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      const { id } = yield* rpc["leads.lead.create"](enquiry);
      const twin = yield* rpc["leads.lead.create"](enquiry);
      const steps = yield* inOrder([
        rpc["leads.lead.update"]({
          id,
          input: { organisationName: Option.some("Acme Pty Ltd") },
          version: 1,
        }),
        rpc["leads.lead.assign"]({ id, owner: lee, version: 2 }),
        rpc["leads.lead.unassign"]({ id, version: 3 }),
        rpc["leads.lead.disqualify"]({ id, reason: "no-budget", version: 4 }),
        rpc["leads.lead.set-status"]({ id, status: "new", version: 5 }),
        rpc["leads.lead.rescore"]({ id }),
        rpc["leads.lead.convert"]({ id, input: {}, version: 6 }),
      ]);
      expect(Array.map(steps, ({ status }) => status)).toEqual([
        "new",
        "new",
        "new",
        "disqualified",
        "new",
        "new",
        "converted",
      ]);
      const alike = yield* rpc["leads.lead.find-duplicates"]({ id: twin.id });
      expect(Array.map(alike.parties, ({ partyId }) => partyId)).toEqual(
        Array.map(
          Option.toArray((yield* rpc["leads.lead.get"]({ id })).conversion),
          ({ partyId }) => partyId,
        ),
      );
    }).pipe(as("ana")),
  );

  it.effect("keeps a segment, and says who has agreed", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      const acme = yield* newParty("Acme");
      yield* rpc["marketing.consent.grant"]({
        partyId: acme,
        input: { channel: "sms", basis: "express", source: "checkout" },
      });
      yield* rpc["marketing.consent.unsubscribe"]({ partyId: acme, input: { source: "reply" } });
      const consents = yield* rpc["marketing.consent.for-party"]({ partyId: acme });
      expect(Array.map(consents, ({ status }) => status)).toContain("withdrawn");

      const { id } = yield* rpc["marketing.segment.create"]({ name: "Guests" });
      const steps = yield* inOrder([
        rpc["marketing.segment.add-members"]({ id, partyIds: [acme], version: 1 }),
        rpc["marketing.segment.update"]({ id, input: { name: "Speakers" }, version: 2 }),
        rpc["marketing.segment.archive"]({ id, version: 3 }),
        rpc["marketing.segment.restore"]({ id, version: 4 }),
      ]);
      expect(Array.map(steps, ({ audit }) => audit.version)).toEqual([2, 3, 4, 5]);
      const evaluated = yield* rpc["marketing.segment.evaluate"]({ id, options: {}, page: {} });
      const previewed = yield* rpc["marketing.segment.preview"]({
        criteria: { kind: "Organisation" },
        options: { consent: "sms" },
        page: {},
      });
      expect([evaluated.items.length, previewed.items.length]).toEqual([1, 0]);
      yield* rpc["marketing.segment.remove-members"]({ id, partyIds: [acme], version: 5 });
      const listed = yield* rpc["marketing.segment.list"]({ query: {}, page: {} });
      expect(listed.items).toEqual([yield* rpc["marketing.segment.get"]({ id })]);
    }).pipe(as("ana")),
  );

  it.effect("carries out an activity", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      yield* rpc["activities.activity.log"]({ type: "note", subject: "Likes oak" });
      const { id } = yield* rpc["activities.activity.plan"]({ type: "task", subject: "Call" });
      const steps = yield* inOrder([
        rpc["activities.activity.update"]({ id, input: { type: "call" }, version: 1 }),
        rpc["activities.activity.cancel"]({ id, version: 2 }),
        rpc["activities.activity.reopen"]({ id, version: 3 }),
        rpc["activities.activity.archive"]({ id, version: 4 }),
        rpc["activities.activity.restore"]({ id, version: 5 }),
      ]);
      expect(Array.map(steps, ({ status }) => status)).toEqual([
        "planned",
        "cancelled",
        "planned",
        "planned",
        "planned",
      ]);
      const calls = yield* rpc["activities.activity.list"]({
        query: { eq: { type: "call" } },
        page: {},
      });
      expect(calls.items).toEqual([yield* rpc["activities.activity.get"]({ id })]);
    }).pipe(as("ana")),
  );

  it.effect("keeps a pipeline, and an opportunity in it", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      const partyId = yield* newParty("Acme");
      const pipeline = yield* rpc["opportunities.pipeline.create"](pipelineInput);
      const { id, stageId } = yield* rpc["opportunities.opportunity.create"]({
        name: "Chairs",
        pipelineId: pipeline.id,
        partyId,
      });
      const steps = yield* inOrder([
        rpc["opportunities.opportunity.update"]({ id, input: { name: "Tables" }, version: 1 }),
        rpc["opportunities.opportunity.win"]({ id, input: {}, version: 2 }),
        rpc["opportunities.opportunity.reopen"]({ id, version: 3 }),
        rpc["opportunities.opportunity.lose"]({ id, input: {}, version: 4 }),
        rpc["opportunities.opportunity.archive"]({ id, version: 5 }),
        rpc["opportunities.opportunity.restore"]({ id, version: 6 }),
      ]);
      expect(Array.map(steps, ({ status }) => status)).toEqual([
        "open",
        "won",
        "open",
        "lost",
        "lost",
        "lost",
      ]);
      const closed = yield* Effect.flip(
        rpc["opportunities.opportunity.move"]({ id, input: { stageId }, version: 7 }),
      );
      expect(closed._tag).toBe("InvalidTransition");
      expect((yield* rpc["opportunities.opportunity.get"]({ id })).name).toBe("Tables");
      const rotting = yield* rpc["opportunities.opportunity.find-rotting"]({
        pipelineId: pipeline.id,
        page: {},
      });
      const { lost } = yield* rpc["opportunities.opportunity.metrics"]({
        pipelineId: pipeline.id,
      });
      expect([rotting.items.length, lost]).toEqual([0, 1]);

      const kept = yield* inOrder([
        rpc["opportunities.pipeline.update"]({
          id: pipeline.id,
          input: { name: "Contracts" },
          version: 1,
        }),
        rpc["opportunities.pipeline.archive"]({ id: pipeline.id, version: 2 }),
        rpc["opportunities.pipeline.restore"]({ id: pipeline.id, version: 3 }),
        rpc["opportunities.pipeline.get"]({ id: pipeline.id }),
      ]);
      expect(Array.map(kept, ({ audit }) => audit.version)).toEqual([2, 3, 4, 4]);
      const listed = yield* rpc["opportunities.pipeline.list"]({ query: {}, page: {} });
      expect(Array.map(listed.items, ({ name }) => name)).toEqual(["Contracts"]);
    }).pipe(as("ana")),
  );
});
