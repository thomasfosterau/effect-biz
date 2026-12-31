import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Forecast from "../../src/crm/Forecast.ts";
import * as CrmRpc from "../../src/crm/Rpc.ts";
import { clients, form, host, HostApi, rpcs, sendRpc, signIn, user } from "./Api.fixtures.ts";
import { as, organisation, person } from "./fixtures.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

/** What JSON:API wraps around every resource, the same in every document. */
const ENVELOPE = HashSet.make("links", "jsonapi", "included", "relationships");

const isList = Schema.is(Schema.Array(Schema.Json));
const isRecord: (value: Schema.Json) => value is Schema.JsonObject = Schema.is(
  Schema.Record(Schema.String, Schema.Json),
);

/** A document without {@link ENVELOPE}, which would be nearly all of it. */
const withoutEnvelope = (value: Schema.Json): Schema.Json => {
  if (isList(value)) return Array.map(value, withoutEnvelope);
  return isRecord(value)
    ? Record.map(
        Record.filter(value, (_, key) => !HashSet.has(ENVELOPE, key)),
        withoutEnvelope,
      )
    : value;
};

const { paths, tags, components } = OpenApi.fromApi(HostApi);

const headers = {};
const lee: Party.Account = { type: "User", id: "lee" };
const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });
const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));

const weighted = (lines: ReadonlyArray<Forecast.Line>) =>
  Array.map(
    lines,
    (line) => `${BigDecimal.format(line.weighted.amount)} ${line.weighted.currency}`,
  );

/** Parties, as the host's own pages would enter them. */
const newParty = Effect.fnUntraced(function* (details: Party.Details, labels: Array<string> = []) {
  const parties = yield* Parties.Parties;

  return (yield* parties.create({ details, tags: labels })).id;
});

const newPipeline = {
  name: "New business",
  stages: [
    { name: "Qualified", probability: percent("10") },
    { name: "Proposal", probability: percent("50"), requiredFields: ["value"] },
  ],
} as const;

const enquiry = {
  person: { givenName: "Sam", familyName: "Lee" },
  organisationName: "Acme",
  email: "sam@example.com",
  source: "web-form",
} as const;

describe("the contract", () => {
  it("is this OpenAPI document", () => {
    expect(withoutEnvelope(decodeJson(encodeJson({ paths, tags, components })))).toMatchSnapshot();
  });

  it("offers the same commands on both surfaces", () => {
    const http = Array.flatMap(Record.values(paths), ({ get, post, patch }) =>
      Array.map(
        Array.filter([get, post, patch], Predicate.isNotUndefined),
        ({ operationId }) => operationId,
      ),
    );
    // RPC has the one list; HTTP keeps what is personal out of its URL.
    expect(http.toSorted()).toEqual(
      [...rpcs.requests.keys(), "leads.lead.search", "opportunities.opportunity.search"].toSorted(),
    );
  });

  it("answers a website's form with nothing", () => {
    expect(Record.keys(paths["/leads/capture"]?.post?.responses ?? {})).toContain("204");
    const answers = globalThis.Array.from(CrmRpc.LeadFormRpcs.requests.values(), (rpc) =>
      Schema.toJsonSchemaDocument(rpc.successSchema),
    );
    expect(encodeJson(answers)).not.toMatch(/"properties"/);
  });
});

layer(host, { buildPerTest: true })("the CRM over HTTP", (it) => {
  it.effect("takes an enquiry from a website through to a won opportunity", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      yield* signIn(form);
      yield* http["lead-forms"]["lead.capture"]({ payload: { meta: enquiry } });
      const denied = yield* Effect.flip(http.leads["lead.list"]({ query: {} }));
      expect(denied._tag).toBe("Forbidden");

      yield* signIn(user("ana"));
      const found = yield* http.leads["lead.search"]({
        payload: { meta: { query: {}, page: {}, holding: { email: "SAM@example.com" } } },
      });
      const lead = yield* Effect.fromOption(Array.head(found.data));
      const params = { id: lead.id };
      yield* http.leads["lead.assign"]({ params, payload: { meta: { owner: lee, version: 1 } } });
      const mine = yield* http.leads["lead.list"]({
        query: { ownerType: "User", ownerId: "lee", filter: Filter.eq("status", "new") },
      });
      expect(Array.map(mine.data, ({ id }) => id)).toEqual([lead.id]);

      const { data: pipeline } = yield* http.opportunities["pipeline.create"]({
        headers,
        payload: { data: { type: "pipelines", attributes: newPipeline } },
      });
      const proposal = yield* Effect.fromOption(Array.last(pipeline.attributes.stages));
      const { data: opened } = yield* http.opportunities["opportunity.convert-lead"]({
        headers,
        params,
        payload: { meta: { name: "Forty chairs", pipelineId: pipeline.id, version: 2 } },
      });
      expect(opened.attributes.leadId).toEqual(Option.some(lead.id));
      const converted = yield* http.leads["lead.get"]({ params, query: {} });
      expect(converted.data.attributes.status).toBe("converted");

      const move = (version: number, value?: Money.Money) =>
        http.opportunities["opportunity.move"]({
          params: { id: opened.id },
          payload: {
            meta: {
              stageId: proposal.id,
              version,
              ...(value !== undefined && { value: Option.some(value) }),
            },
          },
        });
      const incomplete = yield* Effect.flip(move(1));
      const { data: moved } = yield* move(1, aud("4000"));
      const stale = yield* Effect.flip(move(1, aud("5000")));
      expect([incomplete._tag, stale._tag]).toEqual(["ValidationError", "ConcurrencyConflict"]);

      const forecast = yield* http.opportunities["opportunity.forecast"]({
        payload: { meta: { pipelineId: pipeline.id } },
      });
      expect(weighted(forecast.meta.totals)).toEqual(["2000 AUD"]);

      yield* http.opportunities["opportunity.win"]({
        params: { id: opened.id },
        payload: { meta: { reason: "price", version: moved.meta?.version ?? 0 } },
      });
      const metrics = yield* http.opportunities["opportunity.metrics"]({
        payload: { meta: { pipelineId: pipeline.id } },
      });
      expect(metrics.meta).toMatchObject({ opened: 1, open: 0, won: 1, wonValue: [aud("4000")] });
    }).pipe(as("ana")),
  );

  it.effect("evaluates a segment to those who agreed, a page at a time", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { marketing } = http;
      yield* signIn(user("ana"));
      const partyIds = yield* Effect.forEach(
        ["Acme", "Beta", "Coil"],
        (name) => newParty(organisation(name), ["vip"]),
        { concurrency: 1 },
      );
      yield* Effect.forEach(
        Array.take(partyIds, 2),
        (id) =>
          marketing["consent.grant"]({
            params: { id },
            payload: { meta: { channel: "email", basis: "express", source: "phone-call" } },
          }),
        { concurrency: 1 },
      );
      const { data: segment } = yield* marketing["segment.create"]({
        headers,
        payload: {
          data: { type: "segments", attributes: { name: "VIPs", criteria: { tags: ["vip"] } } },
        },
      });
      const evaluate = (query: { readonly consent?: "email"; readonly page?: { size: number } }) =>
        marketing["segment.evaluate"]({ params: { id: segment.id }, query });
      const everyone = yield* evaluate({});
      const agreed = yield* evaluate({ consent: "email" });
      const paged = yield* evaluate({ consent: "email", page: { size: 1 } });
      expect([everyone.data.length, agreed.data.length, paged.data.length]).toEqual([3, 2, 1]);
      expect(paged.links?.next).toMatch(/\/segments\/.*\/parties\?.*consent=email/);

      const gone = yield* Effect.fromOption(Array.head(partyIds));
      const stopped = yield* marketing["consent.unsubscribe"]({
        params: { id: gone },
        payload: { meta: { source: "unsubscribe-link" } },
      });
      expect(Array.map(stopped.data, ({ attributes }) => attributes.status)).toContain("withdrawn");
      const preview = yield* marketing["segment.preview"]({
        payload: { meta: { criteria: { tags: ["vip"] }, options: { consent: "email" } } },
      });
      expect(Array.map(preview.data, ({ id }) => id)).toEqual(
        Array.drop(Array.take(partyIds, 2), 1),
      );
    }).pipe(as("ana")),
  );

  it.effect("lists activities by type, and shows them in a party's timeline", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { activities } = http;
      yield* signIn(user("ana"));
      const id = yield* newParty(person("Sam"));
      yield* activities["activity.log"]({
        headers,
        payload: { meta: { type: "call", subject: "Asked for a price", partyIds: [id] } },
      });
      yield* activities["activity.plan"]({
        headers,
        payload: {
          meta: { type: "task", subject: "Send the price", partyIds: [id], assignee: lee },
        },
      });
      const calls = yield* activities["activity.list"]({
        query: { partyId: id, filter: Filter.eq("activityType", "call") },
      });
      expect(Array.map(calls.data, ({ attributes }) => attributes.subject)).toEqual([
        "Asked for a price",
      ]);
      const leeDoes = yield* activities["activity.list"]({
        query: { assigneeType: "User", assigneeId: "lee" },
      });
      expect(Array.map(leeDoes.data, ({ attributes }) => attributes.activityType)).toEqual([
        "task",
      ]);

      const timeline = yield* activities["timeline.for-party"]({
        params: { id },
        query: { entryType: "sales.order-confirmed", page: { size: 1 } },
      });
      expect(Array.map(timeline.data, (entry) => entry.id)).toEqual(["sales:o1"]);
      expect(timeline.links?.next).toContain("entryType=sales.order-confirmed");
    }).pipe(as("ana")),
  );

  it.effect("refuses half an account, a misspelt field, and another resource's id", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      yield* signIn(user("ana"));
      const half = yield* http.leads["lead.list"]({
        query: { ownerId: "lee" },
        responseMode: "response-only",
      });
      expect(half.status).toBe(400);
      expect(yield* half.json).toMatchObject({ errors: [{ source: { parameter: "ownerType" } }] });

      const { data: lead } = yield* http.leads["lead.create"]({
        headers,
        payload: { data: { type: "leads", attributes: enquiry } },
      });
      const { data: other } = yield* http.leads["lead.create"]({
        headers,
        payload: { data: { type: "leads", attributes: { ...enquiry, email: "kim@example.com" } } },
      });
      const mixed = yield* Effect.flip(
        http.leads["lead.update"]({
          params: { id: lead.id },
          payload: {
            data: {
              type: "leads",
              id: other.id,
              attributes: { organisationName: Option.some("Beta") },
              meta: { version: 1 },
            },
          },
        }),
      );
      expect(mixed._tag).toBe("ValidationError");
    }).pipe(as("ana")),
  );
});

layer(host, { buildPerTest: true })("the CRM over RPC", (it) => {
  it.effect("takes an enquiry from a website through to an opportunity", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(form);
      expect(yield* rpc["lead-forms.lead.capture"](enquiry)).toBeUndefined();
      yield* signIn(user("ana"));
      const { items } = yield* rpc["leads.lead.list"]({
        query: { eq: { status: "new" } },
        page: {},
        holding: { email: "sam@example.com" },
      });
      const { id: leadId } = yield* Effect.fromOption(Array.head(items));
      const pipeline = yield* rpc["opportunities.pipeline.create"](newPipeline);
      const { lead, opportunity } = yield* rpc["opportunities.opportunity.convert-lead"]({
        leadId,
        input: { name: "Forty chairs", pipelineId: pipeline.id, value: aud("4000") },
        version: 1,
      });
      expect(lead.status).toBe("converted");
      const listed = yield* rpc["opportunities.opportunity.list"]({
        query: {},
        page: {},
        holding: { partyIds: [opportunity.partyId] },
      });
      expect(Array.map(listed.items, ({ id }) => id)).toEqual([opportunity.id]);
      const forecast = yield* rpc["opportunities.opportunity.forecast"]({
        pipelineId: pipeline.id,
      });
      expect(weighted(forecast.totals)).toEqual(["400 AUD"]);

      yield* rpc["marketing.consent.grant"]({
        partyId: opportunity.partyId,
        input: { channel: "email", basis: "express", source: "phone-call" },
      });
      const granted = yield* rpc["marketing.consent.granted"]({
        partyIds: [opportunity.partyId],
        channel: "email",
      });
      expect(granted).toEqual([opportunity.partyId]);

      const planned = yield* rpc["activities.activity.plan"]({
        type: "task",
        subject: "Send the price",
        partyIds: [opportunity.partyId],
      });
      yield* rpc["activities.activity.complete"]({ id: planned.id, input: {}, version: 1 });
      const timeline = yield* rpc["activities.timeline.for-party"]({
        partyId: opportunity.partyId,
        filter: {},
        page: { limit: 1 },
      });
      expect(Array.map(timeline.items, ({ title }) => title)).toEqual(["i2"]);
    }).pipe(as("ana")),
  );

  it.effect("refuses a misspelt condition, which would list everything", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const send = (holding: Schema.JsonObject) =>
        sendRpc("leads.lead.list", { query: {}, page: {}, holding });
      expect(yield* send({ email: "sam@example.com" })).toContain('"Success"');
      const refused = yield* send({ emial: "sam@example.com" });
      expect(refused).toContain("emial");
      expect(refused).not.toContain('"Success"');
    }).pipe(as("ana")),
  );
});
