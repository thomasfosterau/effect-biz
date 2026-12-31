import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Party from "../../src/party/Party.ts";
import * as TimelineSource from "../../src/party/TimelineSource.ts";

const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");
const beta = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d2");

const time = (millis: number) => DateTime.makeUnsafe(millis);

const entry = (id: string, millis: number, type = "sales.quote-sent") =>
  new TimelineSource.TimelineEntry({
    id,
    type,
    at: time(millis),
    title: id,
    detail: Option.none(),
    record: Option.none(),
  });

const source = TimelineSource.fromEntries("sales", (partyId) =>
  Effect.succeed(
    partyId === acme
      ? [entry("a1", 1), entry("a3", 3, "sales.order-confirmed"), entry("a2", 2)]
      : [entry("b2", 2)],
  ),
);

describe("fromEntries", () => {
  const cases: ReadonlyArray<
    readonly [string, Partial<TimelineSource.Request>, ReadonlyArray<string>]
  > = [
    ["the latest first, and by id at the same time", {}, ["a3", "a2", "b2", "a1"]],
    ["one party's", { partyIds: [beta] }, ["b2"]],
    ["one type", { types: ["sales.order-confirmed"] }, ["a3"]],
    ["before a time", { at: { lt: time(2) } }, ["a1"]],
    ["after a time", { at: { gt: time(2) } }, ["a3"]],
    ["at a time, after an id", { at: { gte: time(2), lte: time(2) }, afterId: "a2" }, ["b2"]],
    ["as many as asked for", { limit: 2 }, ["a3", "a2"]],
  ];
  Array.forEach(cases, ([name, request, expected]) =>
    it.effect(`reads ${name}`, () =>
      Effect.gen(function* () {
        const found = yield* source.read({ partyIds: [acme, beta], limit: 10, ...request });
        expect(Array.map(found, ({ id }) => id)).toEqual(expected);
      }).pipe(Tenancy.withTenant(tenant)),
    ),
  );
});
