import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import * as Parties from "../../src/party/Parties.ts";
import * as Profile from "../../src/party/Profile.ts";
import * as PartiesRpc from "../../src/party/Rpc.ts";
import { clients, HostApi, hostWith } from "./Api.fixtures.ts";
import { address, as, newCompany, organisation, person } from "./fixtures.ts";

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

const taxNumber = new Identifier.Identifier({ scheme: "AU.TEST", value: "123456" });

const creditLimit = Money.make(BigDecimal.make(500n, 0), Currency.make("AUD"));

const headers = {};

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
      [...PartiesRpc.PartyRpcs.requests.keys(), "parties.party.search"].toSorted(),
    );
  });
});

layer(hostWith(Authorization.layerPermissive), { buildPerTest: true })("over HTTP", (it) => {
  it.effect("changes a party one command at a time, each at the version it was read at", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { data: acme } = yield* http["party.create"]({
        headers,
        payload: { data: { type: "parties", attributes: { details: organisation("Acme") } } },
      });
      const { data: sam } = yield* http["party.create"]({
        headers,
        payload: { data: { type: "parties", attributes: { details: person("Sam", "Lee") } } },
      });
      const params = { id: sam.id };
      const contact = { kind: "email", value: "sam@example.com" } as const;
      const account = { type: "User", id: "sam" };

      const updated = yield* http["party.update"]({
        params,
        payload: {
          data: {
            type: "parties",
            id: sam.id,
            attributes: { displayName: "Sammy", tags: ["vip"] },
            meta: { version: 1 },
          },
        },
      });
      expect(updated.data.attributes).toMatchObject({ displayName: "Sammy", tags: ["vip"] });
      yield* http["party.add-role"]({ params, payload: { meta: { role: "contact", version: 2 } } });
      const { data: housed } = yield* http["party.add-address"]({
        headers,
        params,
        payload: { meta: { type: "billing", address: address("1 First St"), version: 3 } },
      });
      const addressId = Array.getUnsafe(housed.attributes.addresses, 0).id;
      const { data: moved } = yield* http["party.update-address"]({
        params,
        payload: {
          meta: { addressId, type: "shipping", address: address("2 Second St"), version: 4 },
        },
      });
      expect(moved.attributes.addresses).toMatchObject([
        { id: addressId, type: "shipping", address: { lines: ["2 Second St"] } },
      ]);
      const { data: reachable } = yield* http["party.add-contact-mechanism"]({
        headers,
        params,
        payload: { meta: { ...contact, version: 5 } },
      });
      const contactMechanismId = Array.getUnsafe(reachable.attributes.contactMechanisms, 0).id;
      yield* http["party.update-contact-mechanism"]({
        params,
        payload: { meta: { contactMechanismId, ...contact, purpose: "work", version: 6 } },
      });
      yield* http["party.relate"]({
        params,
        payload: { meta: { kind: "contact-of", partyId: acme.id, role: "manager", version: 7 } },
      });
      const { data: full } = yield* http["party.link-account"]({
        params,
        payload: { meta: { account, version: 8 } },
      });
      expect(full.meta?.version).toBe(9);
      expect(full.attributes).toMatchObject({
        roles: ["contact"],
        contactMechanisms: [{ value: contact.value, purpose: Option.some("work") }],
        relatedParties: [{ kind: "contact-of", partyId: acme.id, role: Option.some("manager") }],
        accounts: [account],
      });

      yield* http["party.unlink-account"]({ params, payload: { meta: { account, version: 9 } } });
      yield* http["party.unrelate"]({
        params,
        payload: { meta: { kind: "contact-of", partyId: acme.id, version: 10 } },
      });
      yield* http["party.remove-contact-mechanism"]({
        params,
        payload: { meta: { contactMechanismId, version: 11 } },
      });
      yield* http["party.remove-address"]({
        params,
        payload: { meta: { addressId, version: 12 } },
      });
      yield* http["party.remove-role"]({
        params,
        payload: { meta: { role: "contact", version: 13 } },
      });
      yield* http["party.archive"]({ params, payload: { meta: { version: 14 } } });
      yield* http["party.restore"]({ params, payload: { meta: { version: 15 } } });
      const { data: bare } = yield* http["party.get"]({ params, query: {} });
      expect(bare.meta?.version).toBe(16);
      expect(bare.attributes).toMatchObject({
        roles: [],
        addresses: [],
        contactMechanisms: [],
        relatedParties: [],
        accounts: [],
      });

      const stale = yield* Effect.flip(
        http["party.archive"]({ params, payload: { meta: { version: 1 } } }),
      );
      const misdirected = yield* Effect.flip(
        http["party.update"]({
          params,
          payload: {
            data: { type: "parties", id: acme.id, attributes: {}, meta: { version: 16 } },
          },
        }),
      );
      expect([stale._tag, misdirected._tag]).toEqual(["ConcurrencyConflict", "ValidationError"]);
    }).pipe(as("ana")),
  );

  it.effect("creates a party once for a repeated idempotency key", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const create = http["party.create"]({
        headers: { "idempotency-key": "k-1" },
        payload: { data: { type: "parties", attributes: { details: organisation("Acme") } } },
      });
      const first = yield* create;
      const second = yield* create;
      expect(second.data.id).toBe(first.data.id);
      expect((yield* http["party.list"]({ query: {} })).data).toHaveLength(1);
    }).pipe(as("ana")),
  );

  it.effect("lists by what is not personal, and searches by what is", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const parties = yield* Parties.Parties;
      const acme = yield* parties.create({
        details: organisation("Acme"),
        roles: ["customer"],
        identifiers: [taxNumber],
      });
      const sam = yield* parties.create({
        details: person("Sam", "Lee"),
        tags: ["vip"],
        contactMechanisms: [
          { kind: "email", value: "sam@example.com" },
          { kind: "phone", value: "+61 2 5550 1234" },
        ],
      });
      yield* parties.relate(sam.id, { kind: "contact-of", partyId: acme.id });
      yield* parties.linkAccount(sam.id, { type: "User", id: "sam" });

      type ListQuery = NonNullable<Parameters<(typeof http)["party.list"]>[0]>["query"];
      const list = (query: ListQuery) =>
        Effect.map(http["party.list"]({ query }), ({ data }) => Array.map(data, ({ id }) => id));
      expect(
        yield* Effect.all(
          [
            list({ sort: [{ field: "displayName", direction: "desc" }] }),
            list({ filter: Filter.eq("displayName", "Acme") }),
            list({ kind: "Person" }),
            list({ role: "customer" }),
            list({ tag: "vip" }),
            list({ relatedTo: acme.id }),
            list({ accountType: "User", accountId: "sam" }),
            list({ mergedInto: acme.id }),
          ],
          { concurrency: 1 },
        ),
      ).toEqual([
        [sam.id, acme.id],
        [acme.id],
        [sam.id],
        [acme.id],
        [sam.id],
        [sam.id],
        [sam.id],
        [],
      ]);
      const page = yield* http["party.list"]({ query: { kind: "Person", page: { size: 1 } } });
      expect(page.links?.self).toContain("kind=Person");

      const half = yield* http["party.list"]({
        query: { accountId: "sam" },
        responseMode: "response-only",
      });
      expect(half.status).toBe(400);
      expect(yield* half.json).toMatchObject({
        errors: [{ source: { parameter: "accountType" } }],
      });

      type Search = Parameters<(typeof http)["party.search"]>[0]["payload"]["meta"];
      const search = (meta: Partial<Search>) =>
        http["party.search"]({ payload: { meta: { query: {}, page: {}, ...meta } } });
      const found = yield* Effect.forEach(
        [
          { email: "SAM@example.com" },
          { phone: "02 5550 1234" },
          { identifier: { scheme: "AU.TEST", value: "123 456" } },
        ],
        (holding) => Effect.map(search({ holding }), ({ data }) => Array.map(data, ({ id }) => id)),
        { concurrency: 1 },
      );
      expect(found).toEqual([[sam.id], [sam.id], [acme.id]]);
      const sorted = { sort: [{ field: "displayName" }] } as const;
      const first = yield* search({ query: sorted, page: { limit: 1 } });
      const cursor = yield* Effect.fromOption(
        first.meta?.nextCursor ?? Option.none(),
        () => "the first page has no cursor" as const,
      );
      const second = yield* search({ query: sorted, page: { limit: 1, cursor } });
      expect([first, second].map(({ data }) => data.map(({ id }) => id))).toEqual([
        [acme.id],
        [sam.id],
      ]);
      expect(second.meta).toEqual({ nextCursor: Option.none() });
    }).pipe(as("ana")),
  );

  it.effect("finds a duplicate, merges it, and answers for its id with the survivor", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const parties = yield* Parties.Parties;
      const kept = yield* parties.create({ details: organisation("Acme") });
      const extra = yield* parties.create({
        details: organisation("Acme Pty Ltd"),
        identifiers: [taxNumber],
        addresses: [{ type: "billing", address: address("1 First St") }],
      });
      const found = yield* http["party.find-duplicates"]({
        payload: { meta: { details: organisation("Zenith"), identifiers: [taxNumber] } },
      });
      expect(found.data.map(({ id }) => id)).toEqual([extra.id]);
      expect(found.meta?.candidates).toEqual([
        { partyId: extra.id, score: 1, reasons: ["identifier"] },
      ]);

      yield* http["party.merge"]({
        headers,
        params: { id: kept.id },
        payload: {
          meta: { mergedIds: [extra.id], choices: { details: extra.id }, version: 1 },
        },
      });
      const { data: survivor } = yield* http["party.get"]({ params: { id: extra.id }, query: {} });
      expect([survivor.id, survivor.attributes.details]).toEqual([kept.id, extra.details]);
      const { meta: snapshot } = yield* http["party.snapshot"]({
        params: { id: kept.id },
        query: { purpose: "billing", from: Country.CountryCode.make("NZ") },
      });
      expect(snapshot).toMatchObject({ partyId: kept.id, legalName: "Acme Pty Ltd" });
      expect(snapshot.addressLines[0]).toBe("1 First St");
    }).pipe(as("ana")),
  );

  it.effect("sets, holds and lists the terms a company trades on", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const company = yield* newCompany("Example Pty Ltd");
      const { id: partyId } = yield* Parties.Parties.use((parties) =>
        parties.create({ details: organisation("Acme") }),
      );
      const params = { id: Profile.profileIdOf(company.id, partyId) };

      const { data: set } = yield* http["customer-profile.set"]({
        params,
        payload: { meta: { creditLimit, group: "wholesale" } },
      });
      expect(set.attributes).toMatchObject({ partyId, creditLimit: Option.some(creditLimit) });
      const version = (value: number) => ({ meta: { version: value } });
      yield* http["customer-profile.place-on-credit-hold"]({ params, payload: version(1) });
      const held = yield* http["customer-profile.list"]({
        query: { filter: Filter.eq("onCreditHold", true) },
      });
      expect(held.data.map(({ id }) => id)).toEqual([params.id]);
      yield* http["customer-profile.release-credit-hold"]({ params, payload: version(2) });
      const { data: released } = yield* http["customer-profile.get"]({ params, query: {} });
      expect([released.attributes.onCreditHold, released.meta?.version]).toEqual([false, 3]);
      const stale = yield* Effect.flip(
        http["customer-profile.set"]({ params, payload: { meta: { version: 1 } } }),
      );
      expect(stale._tag).toBe("ConcurrencyConflict");

      yield* http["supplier-profile.set"]({ params, payload: { meta: { leadTimeDays: 14 } } });
      const { data: supplier } = yield* http["supplier-profile.get"]({ params, query: {} });
      expect(supplier.attributes.leadTimeDays).toEqual(Option.some(14));
      const supplying = yield* http["supplier-profile.list"]({
        query: { filter: Filter.eq("companyId", company.id) },
      });
      expect(supplying.data.map(({ id }) => id)).toEqual([params.id]);

      // The pattern of a profile's id, but not two ids.
      const malformed = Profile.ProfileId.make(`${"-".repeat(36)}.${partyId}`);
      const refused = yield* Effect.flip(
        http["customer-profile.get"]({ params: { id: malformed }, query: {} }),
      );
      expect(refused).toMatchObject({ _tag: "ValidationError", issues: [{ path: ["id"] }] });
    }).pipe(as("ana")),
  );
});

layer(hostWith(Authorization.layerPermissive), { buildPerTest: true })("over RPC", (it) => {
  it.effect("changes a party, with or without the version it was read at", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const acme = yield* rpc["parties.party.create"]({ details: organisation("Acme") });
      const { id } = yield* rpc["parties.party.create"]({ details: person("Sam", "Lee") });
      const input = { kind: "email", value: "sam@example.com" } as const;
      const account = { type: "User", id: "sam" };

      yield* rpc["parties.party.update"]({ id, input: { displayName: "Sammy" }, version: 1 });
      yield* rpc["parties.party.add-role"]({ id, role: "contact" });
      const housed = yield* rpc["parties.party.add-address"]({
        id,
        input: { type: "billing", address: address("1 First St") },
      });
      const addressId = Array.getUnsafe(housed.addresses, 0).id;
      yield* rpc["parties.party.update-address"]({
        id,
        addressId,
        input: { type: "shipping", address: address("2 Second St") },
      });
      const reachable = yield* rpc["parties.party.add-contact-mechanism"]({ id, input });
      const contactMechanismId = Array.getUnsafe(reachable.contactMechanisms, 0).id;
      yield* rpc["parties.party.update-contact-mechanism"]({
        id,
        contactMechanismId,
        input: { ...input, purpose: "work" },
      });
      yield* rpc["parties.party.relate"]({ id, input: { kind: "contact-of", partyId: acme.id } });
      const full = yield* rpc["parties.party.link-account"]({ id, account, version: 8 });
      expect(full).toMatchObject({
        displayName: "Sammy",
        roles: ["contact"],
        addresses: [{ id: addressId, type: "shipping" }],
        contactMechanisms: [{ id: contactMechanismId, purpose: Option.some("work") }],
        relationships: [{ kind: "contact-of", partyId: acme.id }],
        accounts: [account],
      });
      const listed = yield* rpc["parties.party.list"]({
        query: { eq: { displayName: "Sammy" } },
        page: {},
        holding: { email: "sam@example.com", account },
      });
      expect(listed.items).toEqual([full]);

      yield* rpc["parties.party.unlink-account"]({ id, account });
      yield* rpc["parties.party.unrelate"]({ id, kind: "contact-of", partyId: acme.id });
      yield* rpc["parties.party.remove-contact-mechanism"]({ id, contactMechanismId });
      yield* rpc["parties.party.remove-address"]({ id, addressId });
      yield* rpc["parties.party.remove-role"]({ id, role: "contact" });
      yield* rpc["parties.party.archive"]({ id });
      yield* rpc["parties.party.restore"]({ id });
      expect(yield* rpc["parties.party.get"]({ id })).toMatchObject({
        roles: [],
        addresses: [],
        contactMechanisms: [],
        relationships: [],
        accounts: [],
        audit: { version: 16 },
      });
      const stale = yield* Effect.flip(rpc["parties.party.archive"]({ id, version: 1 }));
      expect(stale._tag).toBe("ConcurrencyConflict");
    }).pipe(as("ana")),
  );

  it.effect("adds a contact, creating the organisation with them", () =>
    Effect.gen(function* () {
      const { http, rpc } = yield* clients;
      const made = yield* rpc["parties.party.add-contact"]({
        person: { details: person("Sam", "Lee") },
        organisation: { details: organisation("Acme") },
      });
      const added = yield* http["party.add-contact"]({
        headers,
        payload: {
          meta: { person: { details: person("Kim", "Ng") }, organisation: made.organisation.id },
        },
      });
      expect(added.meta?.organisationId).toBe(made.organisation.id);
      expect(added.data.map(({ id }) => id)).toEqual([made.organisation.id, added.meta?.personId]);
    }).pipe(as("ana")),
  );

  it.effect("finds a duplicate, merges it and takes a snapshot of the survivor", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const kept = yield* rpc["parties.party.create"]({ details: organisation("Acme") });
      const extra = yield* rpc["parties.party.create"]({
        details: organisation("Acme Pty Ltd"),
        identifiers: [taxNumber],
      });
      const [candidate] = yield* rpc["parties.party.find-duplicates"]({
        details: organisation("Zenith"),
        identifiers: [taxNumber],
      });
      expect(candidate).toEqual({ party: extra, score: 1, reasons: ["identifier"] });
      yield* rpc["parties.party.merge"]({ id: kept.id, mergedIds: [extra.id] });
      const snapshot = yield* rpc["parties.party.snapshot"]({ id: extra.id, purpose: "shipping" });
      expect(snapshot).toMatchObject({ partyId: kept.id, identifiers: [taxNumber] });
    }).pipe(as("ana")),
  );

  it.effect("sets, holds and lists the terms a company trades on", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { id: companyId } = yield* newCompany("Example Pty Ltd");
      const { id: partyId } = yield* rpc["parties.party.create"]({ details: organisation("Acme") });
      const key = { companyId, partyId };
      yield* rpc["parties.customer-profile.set"]({ ...key, input: { creditLimit } });
      const held = yield* rpc["parties.customer-profile.place-on-credit-hold"]({
        ...key,
        version: 1,
      });
      const holds = yield* rpc["parties.customer-profile.list"]({
        query: { eq: { onCreditHold: true } },
        page: {},
      });
      expect(holds.items).toEqual([held]);
      yield* rpc["parties.customer-profile.release-credit-hold"](key);
      const customer = yield* rpc["parties.customer-profile.get"](key);
      expect(customer).toMatchObject({
        onCreditHold: false,
        creditLimit: Option.some(creditLimit),
      });

      yield* rpc["parties.supplier-profile.set"]({ ...key, input: { leadTimeDays: 14 } });
      const supplier = yield* rpc["parties.supplier-profile.get"](key);
      expect(supplier.leadTimeDays).toEqual(Option.some(14));
      const suppliers = yield* rpc["parties.supplier-profile.list"]({
        query: { in: { partyId: [partyId] } },
        page: {},
      });
      expect(suppliers.items).toEqual([supplier]);
    }).pipe(as("ana")),
  );
});

/** Permits Kim everything, and Ana, whom every request is from, nothing. */
const kimOnly = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    model: Authorization.model({ principals: ["User"], catalogues: [Parties.actions] }),
    policies: [
      Auth.Policy.permit({
        id: "kim-does-anything",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "kim")),
        resource: Auth.Policy.isType("Party"),
      }),
    ],
  }),
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds, and returns the answer's text. */
const sendRpc = Effect.fn("sendRpc")(function* (tag: string, payload: Schema.Json) {
  const serve = yield* RpcServer.toHttpEffect(PartiesRpc.PartyRpcs);
  const request = HttpServerRequest.fromWeb(
    new Request("http://localhost/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: encodeJson([{ _tag: "Request", id: "1", tag, payload, headers: [] }]),
    }),
  );
  const response = yield* Effect.provideService(
    serve,
    HttpServerRequest.HttpServerRequest,
    request,
  );
  return yield* HttpClientResponse.fromWeb(
    HttpClientRequest.get("http://localhost/rpc"),
    HttpServerResponse.toWeb(response),
  ).text;
});

layer(hostWith(Authorization.layerPermissive), { buildPerTest: true })("a request", (it) => {
  it.effect("is refused for a name nobody reads, on both surfaces", () =>
    Effect.gen(function* () {
      const { http, rpc } = yield* clients;
      const { id } = yield* rpc["parties.party.create"]({ details: organisation("Acme") });
      const search = { query: {}, page: {}, holding: { kind: "Person", emial: "a@b" } } as const;
      const overHttp = yield* Effect.exit(http["party.search"]({ payload: { meta: search } }));
      expect(overHttp).toMatchObject({ _tag: "Failure" });

      expect(yield* sendRpc("parties.party.get", { id })).toContain('"displayName":"Acme"');
      expect(yield* sendRpc("parties.party.list", search)).toContain("emial");
      expect(yield* sendRpc("parties.party.archive", { id, vresion: 7 })).toContain("vresion");
      const stored = yield* rpc["parties.party.get"]({ id });
      expect(stored.audit.version).toBe(1);
    }).pipe(as("ana")),
  );
});

layer(hostWith(kimOnly), { buildPerTest: true })("a caller", (it) => {
  it.effect("is who the request is from, on both surfaces, whoever runs the server", () =>
    Effect.gen(function* () {
      const { http, rpc } = yield* clients;
      const details = organisation("Acme");
      const overHttp = yield* Effect.flip(
        http["party.create"]({
          headers,
          payload: { data: { type: "parties", attributes: { details } } },
        }),
      );
      const overRpc = yield* Effect.flip(rpc["parties.party.create"]({ details }));
      expect([overHttp._tag, overRpc._tag]).toEqual(["Forbidden", "Forbidden"]);
    }).pipe(as("kim")),
  );
});
