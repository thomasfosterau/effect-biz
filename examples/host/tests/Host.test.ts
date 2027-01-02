import { describe, expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CatalogueClient from "@thomasfosterau/effect-biz/catalogue/Client";
import * as PartyClient from "@thomasfosterau/effect-biz/party/Client";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PurchasingClient from "@thomasfosterau/effect-biz/purchasing/Client";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as SalesClient from "@thomasfosterau/effect-biz/sales/Client";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Database from "../src/Database.ts";
import * as Demo from "../src/Demo.ts";
import * as Rpcs from "../src/Rpcs.ts";
import { as, flows, host, quote, requestsOf } from "./suite.ts";

/** The host's RPC endpoint, for requests as Lee. */
const rpc = RpcClient.layerProtocolHttp({
  url: "",
  transformClient: flow(
    requestsOf(Demo.lee),
    HttpClient.mapRequest(HttpClientRequest.appendUrl("/rpc")),
  ),
}).pipe(Layer.provide(RpcSerialization.layerJson));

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

        const names = yield* RpcClient.make(Rpcs.HostRpcs).pipe(
          Effect.flatMap((client) => client["parties.party.list"]({ query: {}, page: {} })),
          Effect.map(({ items }) => Array.map(items, ({ displayName }) => displayName)),
          Effect.provide(rpc),
        );
        expect(names).toContain("Acme Studios");
      }),
    );

    it.effect("answers purchasing's own clients, over JSON:API and RPC", () =>
      Effect.gen(function* () {
        const client = yield* PurchasingClient.makeHttp({ transformClient: requestsOf(Demo.lee) });
        const requisitions = client["purchase-requisitions"];
        const { data } = yield* requisitions["purchase-requisition.create"]({
          headers: {},
          payload: {
            data: {
              type: "purchase-requisitions",
              attributes: { justification: "For the new office" },
            },
          },
        });
        const update = (justification: string) =>
          requisitions["purchase-requisition.update"]({
            params: { id: data.id },
            payload: {
              data: {
                type: "purchase-requisitions",
                id: data.id,
                attributes: { justification: Option.some(justification) },
                meta: { version: 1 },
              },
            },
          });
        yield* update("For the workshop");
        // A second edit of what was read first: the client gets the service's own error back.
        const conflict = yield* Effect.flip(update("For the shop"));
        expect(conflict).toBeInstanceOf(BizError.ConcurrencyConflict);

        const stored = yield* PurchasingClient.makeRpc.pipe(
          Effect.flatMap((rpcs) =>
            rpcs["purchase-requisitions.purchase-requisition.get"]({ id: data.id }),
          ),
          Effect.provide(rpc),
        );
        expect([stored.justification, stored.audit.version]).toEqual([
          Option.some("For the workshop"),
          2,
        ]);
      }),
    );

    it.effect("answers the parties' own clients, over JSON:API and RPC", () =>
      Effect.gen(function* () {
        const { parties } = yield* PartyClient.makeHttp({ transformClient: requestsOf(Demo.lee) });
        const { data } = yield* parties["party.create"]({
          headers: {},
          payload: {
            data: {
              type: "parties",
              attributes: {
                details: new Party.Organisation({ legalName: "Borealis Ltd", tradingNames: [] }),
                roles: ["customer"],
              },
            },
          },
        });
        const addRole = (version: number) =>
          parties["party.add-role"]({
            params: { id: data.id },
            payload: { meta: { role: "supplier", version } },
          });
        yield* addRole(1);
        expect(yield* Effect.flip(addRole(1))).toBeInstanceOf(BizError.ConcurrencyConflict);

        const stored = yield* PartyClient.makeRpc.pipe(
          Effect.flatMap((rpcs) => rpcs["parties.party.get"]({ id: data.id })),
          Effect.provide(rpc),
        );
        expect([stored.displayName, stored.details._tag, stored.roles]).toEqual([
          "Borealis Ltd",
          "Organisation",
          ["customer", "supplier"],
        ]);
      }),
    );

    it.effect("answers the catalogue's own clients, over JSON:API and RPC", () =>
      Effect.gen(function* () {
        const request = {
          quantity: new Quantity.Quantity({
            amount: BigDecimal.fromStringUnsafe("1.255"),
            unit: Quantity.UnitCode.make("KGM"),
          }),
          to: Quantity.UnitCode.make("GRM"),
        };
        const { catalogue } = yield* CatalogueClient.makeHttp({
          transformClient: requestsOf(Demo.lee),
        });
        const { meta } = yield* catalogue["unit.convert"]({ payload: { meta: request } });
        expect([BigDecimal.format(meta.quantity.amount), meta.quantity.unit]).toEqual([
          "1255",
          "GRM",
        ]);

        // Kilograms are no number of hours: the client gets the service's own error back.
        const refused = yield* CatalogueClient.makeRpc.pipe(
          Effect.flatMap((rpcs) =>
            rpcs["catalogue.unit.convert"]({ ...request, to: Quantity.UnitCode.make("HUR") }),
          ),
          Effect.flip,
          Effect.provide(rpc),
        );
        expect(refused).toBeInstanceOf(BizError.BusinessRuleViolation);
      }),
    );

    it.effect("answers sales' own clients, over JSON:API and RPC", () =>
      Effect.gen(function* () {
        const { quotation } = yield* quote();
        const { quotations } = yield* SalesClient.makeHttp({
          transformClient: requestsOf(Demo.lee),
        });
        const send = quotations["quotation.send"]({
          params: { id: quotation.id },
          payload: { meta: { version: 1 } },
        });
        yield* send;
        expect(yield* Effect.flip(send)).toBeInstanceOf(BizError.ConcurrencyConflict);

        const stored = yield* SalesClient.makeRpc.pipe(
          Effect.flatMap((rpcs) => rpcs["quotations.quotation.get"]({ id: quotation.id })),
          Effect.provide(rpc),
        );
        expect([stored.status, stored.lines.length]).toEqual(["sent", 1]);
      }),
    );
  });
});
