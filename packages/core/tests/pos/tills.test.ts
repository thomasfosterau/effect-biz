/** Unit: what happens to a shift, whoever stores it. */
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import * as Money from "../../src/Money.ts";
import * as CashMovement from "../../src/pos/CashMovement.ts";
import * as Tills from "../../src/pos/internal/tills.ts";
import * as Register from "../../src/pos/Register.ts";
import * as Shift from "../../src/pos/Shift.ts";
import * as Store from "../../src/pos/Store.ts";
import { AUD, company, decimal, money, show } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";
const movementId = CashMovement.CashMovementId.make(uuid);
const stamp = { at: audit.createdAt, by: "ana" };

const openedWith = (float: Money.Money) =>
  Result.map(
    Tills.opened(
      {
        id: Register.RegisterId.make(uuid),
        companyId: company,
        storeId: Store.StoreId.make(uuid),
        shifts: 4,
      },
      AUD,
      { float },
      { id: Shift.ShiftId.make(uuid), audit },
    ),
    ({ next }) => next,
  );

const cents = (amount: number) => Money.make(BigDecimal.make(BigInt(amount), 2), AUD);

const Cents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }));

/** Something that happens in a shift, and what it does to the drawer. */
const Happening = Schema.Struct({
  what: Schema.Literals(["paid-in", "paid-out", "dropped", "sales", "refunds", "card"]),
  amount: Cents,
});

/** What a shift is made of, in cents. */
const Day = Arbitrary.schema(
  Schema.Struct({ float: Cents, happenings: Schema.Array(Happening), pieces: Cents }),
);

type Outcome = ReturnType<typeof Tills.took>;

const moved = (kind: CashMovement.Direction) => (shift: Shift.Shift, amount: Money.Money) =>
  Result.map(Tills.moved(shift, movementId, { kind, amount }), ({ next }) => next);

const took =
  (way: Tills.Taken["way"], tender: Shift.Tender) => (shift: Shift.Shift, amount: Money.Money) =>
    Tills.took(shift, { way, tenders: [{ tender, amount }], tax: cents(0) });

/** What each does to the drawer, and how it is recorded. */
const kinds = {
  "paid-in": { sign: 1, record: moved("paid-in") },
  "paid-out": { sign: -1, record: moved("paid-out") },
  dropped: { sign: -1, record: moved("dropped") },
  sales: { sign: 1, record: took("sales", Shift.cash) },
  refunds: { sign: -1, record: took("refunds", Shift.cash) },
  card: { sign: 0, record: took("sales", "card") },
};

describe("a shift", () => {
  it.effect("always has a float, movements and a variance that come to the count", () =>
    Effect.gen(function* () {
      const days = yield* Arbitrary.sampleEffect(Day, { count: 100, seed: 42 });
      const sums = yield* Effect.forEach(
        days,
        ({ float, happenings, pieces }) =>
          Effect.gen(function* () {
            const opened: Outcome = openedWith(cents(float));
            const worked = yield* Effect.fromResult(
              Array.reduce(happenings, opened, (current: Outcome, { what, amount }) =>
                Result.flatMap(current, (shift) => kinds[what].record(shift, cents(amount))),
              ),
            );
            const count = [{ denomination: decimal("0.01"), pieces }];
            const { next } = yield* Effect.fromResult(
              Tills.closed(worked, { count, reason: "Counted" }, stamp),
            );
            const { variance, counted } = yield* Effect.fromOption(next.closing);
            const change = Array.reduce(
              happenings,
              0,
              (sum, { what, amount }) => sum + kinds[what].sign * amount,
            );

            return {
              actual: [show(counted), show(variance)],
              expected: [show(cents(pieces)), show(cents(pieces - float - change))],
            };
          }),
        { concurrency: 1 },
      );
      expect(Array.map(sums, ({ actual }) => actual)).toEqual(
        Array.map(sums, ({ expected }) => expected),
      );
    }),
  );

  it.effect("keeps what each tender took and gave back, with the tax", () =>
    Effect.gen(function* () {
      const shift = yield* Effect.fromResult(openedWith(money("50")));
      const sold = yield* Effect.fromResult(
        Tills.took(shift, {
          way: "sales",
          tenders: [
            { tender: "card", amount: money("20") },
            { tender: "cash", amount: money("2.50") },
            { tender: "card", amount: money("10") },
          ],
          tax: money("2.95"),
        }),
      );
      const { totals } = yield* Effect.fromResult(
        Tills.took(sold, {
          way: "refunds",
          tenders: [{ tender: "card", amount: money("11") }],
          tax: money("1"),
        }),
      );
      expect(
        Array.map(totals.takings, ({ tender, sales, refunds }) => [
          tender,
          show(sales),
          show(refunds),
        ]),
      ).toEqual([
        ["card", "30 AUD", "11 AUD"],
        ["cash", "2.5 AUD", "0 AUD"],
      ]);
      expect([totals.salesTax, totals.refundedTax].map(show)).toEqual(["2.95 AUD", "1 AUD"]);
    }),
  );

  it.effect("says nothing of how much is missing until a reason is given", () =>
    Effect.gen(function* () {
      const shift = yield* Effect.fromResult(openedWith(money("73.15")));
      const refused = yield* Effect.flip(
        Effect.fromResult(Tills.closed(shift, { count: [] }, stamp)),
      );
      expect(refused.code).toBe("pos.unexplained-variance");
      expect(refused.reason).not.toContain("73");
      expect(refused.details).toEqual(Option.some({ shiftId: uuid }));
    }),
  );
});
