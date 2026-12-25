/** Integration: what the Reserve Bank's table comes to, over a client that answers with an excerpt. */
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as ReserveBank from "../../src/au/ReserveBank.ts";
import * as RateSource from "../../src/exchange-rates/RateSource.ts";
import { day } from "../catalogue/fixtures.ts";

// Table F11.1 as published, cut down to six columns and three days.
const TABLE = `\uFEFFF11.1  EXCHANGE RATES
Title,A$1=USD,Trade-weighted Index May 1970 = 100,A$1=JPY,A$1=IDR,A$1=AED,A$1=SDR
Description,AUD/USD Exchange Rate; see notes for further detail.,Australian Dollar Trade-weighted Index,AUD/JPY Exchange Rate,AUD/IDR Exchange Rate,AUD/AED Exchange Rate,AUD/SDR Exchange Rate
Units,USD,Index,JPY,IDR,AED,SDR


Publication date,24-Dec-2026,24-Dec-2026,24-Dec-2026,24-Dec-2026,01-Oct-2024,24-Dec-2026
Series ID,FXRUSD,FXRTWI,FXRJY,FXRIR,FXRUAED,FXRSDR
03-Jan-2023,0.6828,61.40,88.48,10635,2.5077,0.5131
23-Dec-2026,0.6500,61.10,105.30,12001,,0.4902
24-Dec-2026,0.6519,61.20,105.51,12013,,0.4911

`;

const published = (on: string, body = TABLE, status = 200) =>
  Effect.gen(function* () {
    const client = HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body, { status }))),
    );
    const services = yield* Layer.build(
      ReserveBank.layer.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client))),
    );
    return yield* Context.get(services, RateSource.RateSource).published(day(on));
  });

describe("the Reserve Bank's rates", () => {
  it.effect("are what a dollar is worth in each currency quoted on the day", () =>
    Effect.gen(function* () {
      const rates = yield* published("2026-12-24");
      expect(
        Arr.map(rates, ({ from, to, rate, on, source }) =>
          [from, to, BigDecimal.format(rate.value), on, source].join(" "),
        ),
      ).toEqual([
        "AUD USD 0.6519 2026-12-24 RBA",
        "AUD JPY 105.51 2026-12-24 RBA",
        "AUD IDR 12013 2026-12-24 RBA",
        "AUD XDR 0.4911 2026-12-24 RBA",
      ]);
    }),
  );

  it.effect("are none on a day without any, and unsupported before the table starts", () =>
    Effect.gen(function* () {
      expect(yield* published("2026-12-25")).toEqual([]);
      expect(yield* Effect.flip(published("2022-12-30"))).toMatchObject({
        _tag: "Unsupported",
        feature: "rates before 2023-01-03",
      });
    }),
  );

  it.effect.each([
    ["the site is down", "", 503],
    ["it answers with a page", "<html></html>", 200],
    ["a rate is not a number", TABLE.replace("0.6519", "n.a."), 200],
  ] as const)("are unavailable when %s", ([, body, status]) =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(published("2026-12-24", body, status))).toMatchObject({
        _tag: "Unavailable",
        service: "ReserveBank",
      });
    }),
  );
});
