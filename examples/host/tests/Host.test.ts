import { describe, expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Database from "../src/Database.ts";
import * as Demo from "../src/Demo.ts";
import * as Rpcs from "../src/Rpcs.ts";
import { as, flows, host, quote, requestsOf } from "./suite.ts";

/** SQLite in a temporary file, whatever database the environment names. */
const sqlite = Database.layer.pipe(
  Layer.provide([NodeServices.layer, ConfigProvider.layer(ConfigProvider.fromUnknown({}))]),
);

describe("the host on SQLite", () => {
  layer(host.pipe(Layer.provide(sqlite)), { excludeTestServices: true })((it) => {
    flows(it);

    it.effect("numbers and prices for the company the request names", () =>
      Effect.gen(function* () {
        const { quotation } = yield* quote({ companyId: Demo.newZealand });
        const { number, totals } = quotation.attributes;
        expect([
          number,
          totals.subtotal.currency,
          BigDecimal.format(totals.subtotal.amount),
        ]).toEqual(["Q-0001", "NZD", "1520"]);
      }),
    );

    it.effect("answers a repeated request with what the first one made", () =>
      Effect.gen(function* () {
        const first = yield* quote({ key: "once" });
        const again = yield* quote({ key: "once" });
        expect(again.quotation.id).toBe(first.quotation.id);
      }),
    );

    it.effect("refuses strangers, others' companies and what a role does not allow", () =>
      Effect.gen(function* () {
        const stranger = yield* as({ ...Demo.lee, id: "nobody" });
        const elsewhere = yield* as(
          Demo.lee,
          Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
        );
        const customer = yield* as(Demo.sam);
        const refusals = yield* Effect.forEach(
          [stranger, elsewhere, customer],
          (client) => Effect.flip(client.quotations["quotation.list"]({ query: {} })),
          { concurrency: 1 },
        );
        expect(Array.map(refusals, ({ _tag }) => _tag)).toEqual([
          "Unauthenticated",
          "Forbidden",
          "Forbidden",
        ]);
      }),
    );

    it.effect("shows a customer their own tickets alone", () =>
      Effect.gen(function* () {
        const website = yield* as(Demo.website);
        yield* website["customer-tickets"]["ticket.open-as-guest"]({
          headers: {},
          payload: {
            meta: { subject: "Opening hours", message: "When?", email: "guest@example.com" },
          },
        });
        const sam = yield* as(Demo.sam);
        const { data: opened } = yield* sam["customer-tickets"]["ticket.open"]({
          headers: {},
          payload: {
            data: {
              type: "customer-tickets",
              attributes: { subject: "Wobbly desk", message: "It wobbles." },
            },
          },
        });
        const { data: seen } = yield* sam["customer-tickets"]["ticket.list"]({ query: {} });
        expect(Array.map(seen, ({ id }) => id)).toEqual([opened.id]);
        const lee = yield* as(Demo.lee);
        const { data: all } = yield* lee.tickets["ticket.list"]({ query: {} });
        expect(all).toHaveLength(2);
      }),
    );

    it.effect("serves its documentation, and the same services over RPC", () =>
      Effect.gen(function* () {
        const pages = yield* Effect.forEach(
          ["/docs", "/openapi.json"],
          (path) => HttpClient.get(path),
          { concurrency: 1 },
        );
        expect(Array.map(pages, ({ status }) => status)).toEqual([200, 200]);

        const protocol = RpcClient.layerProtocolHttp({
          url: "",
          transformClient: flow(
            requestsOf(Demo.lee),
            HttpClient.mapRequest(HttpClientRequest.appendUrl("/rpc")),
          ),
        }).pipe(Layer.provide(RpcSerialization.layerJson));
        const names = yield* RpcClient.make(Rpcs.HostRpcs).pipe(
          Effect.flatMap((client) => client["parties.party.list"]({ query: {}, page: {} })),
          Effect.map(({ items }) => Array.map(items, ({ displayName }) => displayName)),
          Effect.provide(protocol),
        );
        expect(names).toContain("Acme Studios");
      }),
    );
  });
});
