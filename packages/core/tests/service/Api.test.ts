import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashSet from "effect/HashSet";
import * as HttpApi from "effect/http-api/HttpApi";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as TicketsHttpApi from "../../src/service/HttpApi.ts";
import * as TicketsRpc from "../../src/service/Rpc.ts";
import * as Ticket from "../../src/service/Ticket.ts";
import {
  clients,
  form,
  host,
  HostApi,
  sendRpc,
  signIn,
  signInUnnamed,
  user,
} from "./Api.fixtures.ts";
import { as, newPerson, request, withCompany } from "./fixtures.ts";

/** Runs a test for a new company, set up by staff; its requests are from whoever signs in. */
const inCompany = <A, E, R>(self: Effect.Effect<A, E, R>) => withCompany(self).pipe(as("ana"));

const article = new Ticket.ArticleRef({
  source: "pulpit",
  type: "help-article",
  id: "reset-password",
  locale: Option.none(),
});

/** Sam and Kim each have an account; Ana is staff. */
const customers = Effect.all([newPerson("Sam", "sam"), newPerson("Kim", "kim")], {
  concurrency: 1,
});

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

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

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

describe("the contract", () => {
  it("is this OpenAPI document", () => {
    const { paths, tags } = OpenApi.fromApi(HostApi);
    expect(withoutEnvelope(decodeJson(encodeJson({ paths, tags })))).toMatchSnapshot();
  });

  it("has nowhere in a customer's schemas for what only staff see", () => {
    const rpcs = globalThis.Array.from(TicketsRpc.CustomerRpcs.requests.values(), (rpc) => [
      Schema.toJsonSchemaDocument(rpc.payloadSchema),
      Schema.toJsonSchemaDocument(rpc.successSchema),
    ]);
    const http = OpenApi.fromApi(HttpApi.make("portal").add(TicketsHttpApi.CustomerGroup));
    const staff = OpenApi.fromApi(HttpApi.make("staff").add(TicketsHttpApi.StaffGroup));
    const staffOnly = /"(visibility|assignee|account|guest|priority)"/;
    expect(encodeJson(staff)).toMatch(staffOnly);
    expect(encodeJson(http)).not.toMatch(staffOnly);
    expect(encodeJson(rpcs)).not.toMatch(staffOnly);
  });
});

layer(host, { buildPerTest: true })("tickets over HTTP", (it) => {
  it.effect("carries a conversation, and keeps the internal note from its customer", () =>
    inCompany(
      Effect.gen(function* () {
        yield* customers;
        const { http } = yield* clients;
        const portal = http["customer-tickets"];
        const staff = http.tickets;

        yield* signIn(user("sam"));
        const { data: opened } = yield* portal["ticket.open"]({
          headers: {},
          payload: { data: { type: "customer-tickets", attributes: request } },
        });
        const params = { id: opened.id };

        yield* signIn(user("ana"));
        yield* staff["ticket.add-internal-note"]({
          headers: {},
          params,
          payload: { meta: { body: "Third one today." } },
        });
        yield* staff["ticket.reply"]({
          headers: {},
          params,
          payload: { meta: { body: "Try resetting it.", articles: [article] } },
        });
        const read = yield* staff["message.list"]({ params, query: { page: { size: 2 } } });
        expect(read.data.map(({ attributes }) => attributes.visibility)).toEqual([
          "customer",
          "internal",
        ]);
        expect(read.links?.next).toContain(`/tickets/${opened.id}/messages?`);

        yield* signIn(user("sam"));
        const seen = yield* portal["message.list"]({ params, query: {} });
        expect(seen.data.map(({ attributes }) => [attributes.by, attributes.body])).toEqual([
          ["customer", request.message],
          ["staff", "Try resetting it."],
        ]);
        yield* portal["ticket.reply"]({
          headers: {},
          params,
          payload: { meta: { body: "That worked." } },
        });
        const { data: ticket } = yield* portal["ticket.get"]({ query: {}, params });
        expect(ticket.attributes).toMatchObject({ number: "T-0001", status: "open" });

        yield* signIn(user("kim"));
        const hidden = yield* Effect.flip(portal["ticket.get"]({ query: {}, params }));
        expect(hidden._tag).toBe("NotFound");
        const denied = yield* Effect.flip(staff["ticket.get"]({ query: {}, params }));
        expect(denied._tag).toBe("Forbidden");
      }),
    ),
  );

  it.effect("takes a file with a request, and gives it to its reader to save, not to run", () =>
    inCompany(
      Effect.gen(function* () {
        yield* customers;
        const { http, staffRpc, customerRpc } = yield* clients;
        const portal = http["customer-tickets"];
        yield* signIn(user("sam"));
        const content = Uint8Array.of(0, 60, 255);
        const upload = { name: 'Reçu "1".png', contentType: "image/png", content };
        const { data: opened } = yield* portal["ticket.open"]({
          headers: {},
          payload: {
            data: { type: "customer-tickets", attributes: { ...request, attachments: [upload] } },
          },
        });
        const id = opened.id;
        const { data: messages } = yield* portal["message.list"]({ params: { id }, query: {} });
        const [file] = messages.flatMap(({ attributes }) => attributes.attachments);
        expect(file).toMatchObject({ name: upload.name, contentType: "image/png", size: 3 });
        const params = { id, attachmentId: (yield* Effect.fromNullishOr(file)).id };
        const payload = { ticketId: id, attachmentId: params.attachmentId };

        yield* signIn(user("ana"));
        const [bytes, response] = yield* http.tickets["attachment.download"]({
          params,
          responseMode: "decoded-and-response",
        });
        expect(bytes).toEqual(content);
        expect(response.headers).toMatchObject({
          "content-type": "application/octet-stream",
          "content-disposition": `attachment; filename="Re_u _1_.png"; filename*=UTF-8''Re%C3%A7u%20%221%22.png`,
          "x-content-type-options": "nosniff",
        });
        const read = yield* staffRpc["tickets.attachment.get"](payload);
        expect(read.content).toEqual(content);

        yield* signIn(user("kim"));
        const refused = yield* Effect.all(
          [
            Effect.flip(portal["attachment.download"]({ params })),
            Effect.flip(http.tickets["attachment.download"]({ params })),
            Effect.flip(customerRpc["customer-tickets.attachment.get"](payload)),
          ],
          { concurrency: 1 },
        );
        expect(refused.map(({ _tag }) => _tag)).toEqual(["NotFound", "Forbidden", "NotFound"]);
      }),
    ),
  );

  it.effect("changes the version a command names, and refuses a stale one", () =>
    inCompany(
      Effect.gen(function* () {
        const [requesterId] = yield* customers;
        const { http } = yield* clients;
        const staff = http.tickets;
        yield* signIn(user("ana"));
        const { data: opened } = yield* staff["ticket.open"]({
          headers: {},
          payload: {
            data: { type: "tickets", attributes: { ...request, requesterId, channel: "phone" } },
          },
        });
        const params = { id: opened.id };
        const update = (id: Ticket.TicketId, version: number) =>
          staff["ticket.update"]({
            params,
            payload: {
              data: { type: "tickets", id, attributes: { priority: "high" }, meta: { version } },
            },
          });
        const { data: updated } = yield* update(opened.id, 1);
        expect([updated.attributes.priority, updated.meta?.version]).toEqual(["high", 2]);

        const assignee = { type: "User", id: "ana" };
        const refusals = yield* Effect.all(
          [
            Effect.flip(update(opened.id, 1)),
            Effect.flip(
              staff["ticket.assign"]({ params, payload: { meta: { assignee, version: 1 } } }),
            ),
            Effect.flip(update(Ticket.TicketId.make(requesterId), 2)),
          ],
          { concurrency: 1 },
        );
        expect(refusals.map(({ _tag }) => _tag)).toEqual([
          "ConcurrencyConflict",
          "ConcurrencyConflict",
          "ValidationError",
        ]);
        const { data: assigned } = yield* staff["ticket.assign"]({
          params,
          payload: { meta: { assignee, version: 2 } },
        });
        expect(assigned.attributes.assignee).toEqual(Option.some(assignee));
      }),
    ),
  );

  it.effect("lists by who a ticket concerns and by status", () =>
    inCompany(
      Effect.gen(function* () {
        const [sam, kim] = yield* customers;
        const { http } = yield* clients;
        const staff = http.tickets;
        yield* signIn(user("ana"));
        const open = (requesterId: typeof sam, subject: string) =>
          staff["ticket.open"]({
            headers: {},
            payload: {
              data: {
                type: "tickets",
                attributes: { ...request, subject, requesterId, channel: "phone" },
              },
            },
          });
        const { data: first } = yield* open(sam, "First");
        yield* open(sam, "Second");
        yield* open(kim, "Third");
        yield* staff["ticket.set-status"]({
          params: { id: first.id },
          payload: { meta: { status: "resolved", version: 1 } },
        });
        yield* staff["ticket.assign"]({
          params: { id: first.id },
          payload: { meta: { assignee: { type: "User", id: "ana" }, version: 2 } },
        });
        type StaffQuery = NonNullable<Parameters<(typeof staff)["ticket.list"]>[0]>["query"];
        const subjects = (query: StaffQuery) =>
          Effect.map(staff["ticket.list"]({ query }), ({ data }) =>
            Array.map(data, ({ attributes }) => attributes.subject),
          );
        const sort = [{ field: "number", direction: "asc" }] as const;
        expect(yield* subjects({ requesterId: sam, sort })).toEqual(["First", "Second"]);
        expect(yield* subjects({ assigneeType: "User", assigneeId: "ana" })).toEqual(["First"]);
        expect(yield* subjects({ filter: Filter.eq("status", "open"), requesterId: sam })).toEqual([
          "Second",
        ]);
        const half = yield* staff["ticket.list"]({
          query: { assigneeId: "ana" },
          responseMode: "response-only",
        });
        expect(half.status).toBe(400);
        expect(yield* half.json).toMatchObject({
          errors: [{ source: { parameter: "assigneeType" } }],
        });

        yield* signIn(user("sam"));
        type MyQuery = Parameters<(typeof http)["customer-tickets"]["ticket.list"]>[0]["query"];
        const mine = (filter: Pick<MyQuery, "filter">) =>
          Effect.map(
            http["customer-tickets"]["ticket.list"]({ query: { latestBy: "opened", ...filter } }),
            ({ data }) => Array.map(data, ({ attributes }) => attributes.subject),
          );
        expect(yield* mine({})).toHaveLength(2);
        expect(yield* mine({ filter: Filter.eq("status", "resolved") })).toEqual(["First"]);
        const both = Filter.and(
          Filter.eq("status", "resolved"),
          Filter.isIn("status", ["open", "closed"]),
        );
        expect(yield* mine({ filter: both })).toEqual([]);
      }),
    ),
  );

  it.effect("takes a guest's form, and answers with a receipt alone", () =>
    inCompany(
      Effect.gen(function* () {
        const [sam] = yield* customers;
        const { http } = yield* clients;
        yield* signIn(form);
        const email = "sam@example.com";
        const receipt = yield* http["customer-tickets"]["ticket.open-as-guest"]({
          headers: {},
          payload: { meta: { ...request, email } },
        });
        expect(Record.keys(receipt.meta).toSorted()).toEqual(["number", "ticketId"]);

        yield* signIn(user("ana"));
        const suggested = yield* http.tickets["ticket.suggest-requesters"]({
          query: {},
          params: { id: receipt.meta.ticketId },
        });
        expect(suggested.meta.partyIds).toEqual([sam]);
        const linked = yield* http.tickets["ticket.link-verified-guest"]({
          payload: { meta: { email, partyId: sam } },
        });
        expect(linked.data.map(({ attributes }) => attributes.requesterId)).toEqual([
          Option.some(sam),
        ]);
      }),
    ),
  );

  it.effect("fails, rather than guessing, for a caller whose principal the host left out", () =>
    inCompany(
      Effect.gen(function* () {
        const { http } = yield* clients;
        yield* signIn(user("ana"));
        yield* signInUnnamed();
        const listed = yield* Effect.exit(http.tickets["ticket.list"]({ query: {} }));
        expect(Exit.hasDies(listed)).toBe(true);
      }),
    ),
  );
});

layer(host, { buildPerTest: true })("tickets over RPC", (it) => {
  it.effect("carries a conversation, and keeps the internal note from its customer", () =>
    inCompany(
      Effect.gen(function* () {
        yield* customers;
        const { staffRpc, customerRpc } = yield* clients;
        yield* signIn(user("sam"));
        const { id } = yield* customerRpc["customer-tickets.ticket.open"](request);

        yield* signIn(user("ana"));
        yield* staffRpc["tickets.ticket.add-internal-note"]({ id, body: "Third one today." });
        yield* staffRpc["tickets.ticket.reply"]({ id, input: { body: "Try resetting it." } });
        const listed = yield* staffRpc["tickets.ticket.list"]({
          query: { eq: { status: "waiting-on-customer" } },
          page: {},
          concerning: {},
        });
        expect(listed.items.map((ticket) => ticket.id)).toEqual([id]);
        const stale = yield* Effect.flip(
          staffRpc["tickets.ticket.set-status"]({ id, status: "resolved", version: 1 }),
        );
        expect(stale._tag).toBe("ConcurrencyConflict");

        yield* signIn(user("sam"));
        const seen = yield* customerRpc["customer-tickets.message.list"]({
          ticketId: id,
          page: {},
        });
        expect(seen.items.map(({ body }) => body)).toEqual([request.message, "Try resetting it."]);
        yield* signIn(user("kim"));
        const hidden = yield* Effect.flip(customerRpc["customer-tickets.ticket.get"]({ id }));
        expect(hidden._tag).toBe("NotFound");
      }),
    ),
  );
});

layer(host, { buildPerTest: true })("a request", (it) => {
  it.effect("is refused for a name nobody reads, on both surfaces", () =>
    inCompany(
      Effect.gen(function* () {
        const [requesterId] = yield* customers;
        const { http, staffRpc } = yield* clients;
        yield* signIn(user("ana"));
        const { id } = yield* staffRpc["tickets.ticket.open"]({
          ...request,
          requesterId,
          channel: "phone",
        });
        const concerning = { requestor: requesterId };
        const list = { query: {}, page: {} };
        expect(yield* sendRpc("tickets.ticket.list", list)).toContain(request.subject);
        expect(yield* sendRpc("tickets.ticket.list", { ...list, concerning })).toContain(
          "requestor",
        );
        const reply = { id, input: { body: "Try resetting it." }, vresion: 7 };
        expect(yield* sendRpc("tickets.ticket.reply", reply)).toContain("vresion");

        const meta = { body: "Try resetting it.", vresion: 7 };
        const overHttp = yield* Effect.exit(
          http.tickets["ticket.reply"]({ params: { id }, headers: {}, payload: { meta } }),
        );
        expect(Exit.isFailure(overHttp)).toBe(true);
        const { items } = yield* staffRpc["tickets.message.list"]({ ticketId: id, page: {} });
        expect(items).toHaveLength(1);
      }),
    ),
  );
});
