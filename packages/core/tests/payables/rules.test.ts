/** Unit: what an ageing comes to, and what a payable that is taken back leaves. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Currency from "../../src/Currency.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Rules from "../../src/payables/internal/rules.ts";
import * as Payable from "../../src/payables/Payable.ts";
import * as Party from "../../src/party/Party.ts";
import { day, money, show } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const AUD = Currency.make("AUD");
const USD = Currency.make("USD");
const clay = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const kiln = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

const stamp = { at: audit.createdAt, by: "ana" };

/** What a payable changes of what is owed, by day. */
const changesOf = (payable: Payable.Payable) =>
  Effect.map(
    Effect.fromResult(Rules.entriesOf(payable)),
    Array.map(({ on, amount }) => `${on} ${amount}`),
  );

describe("the rows of an ageing", () => {
  it("keeps payees and currencies apart, and leaves out what comes to nothing", () => {
    const rows = Rules.rowsOf(
      [
        { payeeId: kiln, currency: AUD, index: 2, amount: 500n },
        { payeeId: clay, currency: USD, index: 0, amount: 100n },
        { payeeId: clay, currency: AUD, index: 1, amount: 300n },
        { payeeId: clay, currency: AUD, index: 2, amount: -300n },
        { payeeId: kiln, currency: USD, index: 1, amount: 0n },
      ],
      [30],
    );
    expect(
      Array.map(rows, ({ payeeId, notDue, overdue, total }) => [
        payeeId === clay ? "clay" : "kiln",
        ...Array.map([notDue, ...overdue, total], show),
      ]),
    ).toEqual([
      // Late and in credit at once: it comes to nothing, and is there to be seen.
      ["clay", "0 AUD", "3 AUD", "-3 AUD", "0 AUD"],
      ["clay", "1 USD", "0 USD", "0 USD", "1 USD"],
      ["kiln", "0 AUD", "0 AUD", "5 AUD", "5 AUD"],
    ]);
  });
});

describe("a payable that is taken back", () => {
  it.effect("takes off what it was, once, and never from before it was owed", () =>
    Effect.gen(function* () {
      const credit = Rules.recorded({
        ...fieldsOf(yield* sampleOf(Payable.Payable)),
        kind: "credit",
        currency: AUD,
        amount: money("12.34"),
        date: day("2026-07-10"),
      }).next;
      const { next } = Rules.cancelled(credit, day("2026-07-01"), stamp);
      expect([next.status, show(next.outstanding)]).toEqual(["cancelled", "0 AUD"]);
      expect(yield* changesOf(next)).toEqual(["2026-07-10 -1234", "2026-07-10 1234"]);

      const again = Rules.cancelled(next, day("2026-08-01"), stamp);
      expect([again.events, Option.isSome(again.next.cancelled)]).toEqual([[], true]);
      expect(yield* changesOf(again.next)).toEqual(yield* changesOf(next));
    }),
  );

  it.effect("is owed while it is held, and owed no more once its document is taken back", () =>
    Effect.gen(function* () {
      const owed = Rules.recorded({
        ...fieldsOf(yield* sampleOf(Payable.Payable)),
        kind: "owed",
        currency: AUD,
        amount: money("12.34"),
        date: day("2026-07-10"),
      }).next;
      const held = Rules.held(owed, Option.none(), stamp).next;
      expect([held.status, show(held.outstanding)]).toEqual(["held", "12.34 AUD"]);
      expect(yield* changesOf(held)).toEqual(["2026-07-10 1234"]);

      const { next } = Rules.cancelled(held, day("2026-07-15"), stamp);
      expect([next.status, show(next.outstanding)]).toEqual(["cancelled", "0 AUD"]);
      expect(yield* changesOf(next)).toEqual(["2026-07-10 1234", "2026-07-15 -1234"]);
    }),
  );
});
