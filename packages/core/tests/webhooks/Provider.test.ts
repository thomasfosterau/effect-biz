/** Unit: both surfaces ask the same of the services, whatever provider is beneath them. */
import { layer } from "@effect/vitest";
import * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import { as } from "../catalogue/fixtures.ts";
import { sendRpcTo } from "../host.fixtures.ts";
import { callEverything, sampleOf, StandIn } from "../provider.fixtures.ts";
import { clients, host, HostApi, rpcs, signIn } from "./fixtures.ts";

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

/** All but what takes a URL: one that a schema alone draws is refused. */
const withoutUrls = (outcomes: Record.ReadonlyRecord<string, string>) =>
  Record.filter(
    outcomes,
    (_, name) => name !== "webhooks.endpoint.create" && name !== "webhooks.endpoint.update",
  );

const url = "https://hooks.example.com/biz";

/** An endpoint with its secret, as a provider answers. */
const withSecret = Effect.map(sampleOf(WebhookEndpoint.WebhookEndpoint), (endpoint) => ({
  endpoint,
  secret: Redacted.make("whsec_dGVzdA=="),
}));

layer(host, { buildPerTest: true })("webhooks over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* everything;
      expect(withoutUrls(rpc)).toMatchInlineSnapshot(`
        {
          "webhooks.delivery.get": "WebhookDeliveries.get",
          "webhooks.delivery.list": "WebhookDeliveries.find",
          "webhooks.delivery.replay": "WebhookDeliveries.replay",
          "webhooks.endpoint.archive": "WebhookEndpoints.archive",
          "webhooks.endpoint.disable": "WebhookEndpoints.disable",
          "webhooks.endpoint.enable": "WebhookEndpoints.enable",
          "webhooks.endpoint.get": "WebhookEndpoints.get",
          "webhooks.endpoint.list": "WebhookEndpoints.find",
          "webhooks.endpoint.restore": "WebhookEndpoints.restore",
          "webhooks.endpoint.reveal-secret": "WebhookEndpoints.revealSecret",
          "webhooks.endpoint.rotate-secret": "WebhookEndpoints.rotateSecret",
        }
      `);
      expect(withoutUrls(http)).toEqual(withoutUrls(rpc));
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn("lee");
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("gives a new endpoint's secret in the clear to its creator alone", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { answer, given } = yield* StandIn;
      const { http } = yield* clients;
      const made = yield* withSecret;
      yield* Ref.set(answer, made);
      const attributes = { url, description: "Warehouse", types: ["sales.*"] } as const;

      const created = yield* http.webhooks["endpoint.create"]({
        payload: { data: { type: "webhook-endpoints", attributes } },
      });
      expect(yield* Ref.get(given)).toEqual([attributes]);
      expect(Redacted.value(created.meta.secret)).toBe("whsec_dGVzdA==");

      const overRpc = yield* sendRpcTo(rpcs)("webhooks.endpoint.create", {
        ...attributes,
        types: ["sales.*"],
      });
      expect(overRpc).toContain("whsec_dGVzdA==");

      // Whatever else answers with the endpoint has no secret.
      yield* Ref.set(answer, made.endpoint);
      const read = yield* http.webhooks["endpoint.get"]({
        params: { id: made.endpoint.id },
        query: {},
      });
      expect(read).not.toHaveProperty("meta.secret");
    }).pipe(as("ana")),
  );

  it.effect("passes on how long a replaced secret signs", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { answer, given } = yield* StandIn;
      const { http } = yield* clients;
      const made = yield* withSecret;
      yield* Ref.set(answer, made);
      const { id } = made.endpoint;

      yield* http.webhooks["endpoint.rotate-secret"]({
        params: { id },
        payload: { meta: { version: 3, overlap: Duration.hours(1) } },
      });
      expect(yield* Ref.get(given)).toEqual([id, { overlap: Duration.hours(1) }, 3]);
    }).pipe(as("ana")),
  );
});
