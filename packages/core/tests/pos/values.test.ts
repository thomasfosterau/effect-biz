/** Unit: what happens to a gift card or a store credit, whoever stores it. */
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import type * as EntityRef from "../../src/EntityRef.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Money from "../../src/Money.ts";
import * as CardCode from "../../src/pos/CardCode.ts";
import * as Values from "../../src/pos/internal/values.ts";
import * as StoredValue from "../../src/pos/StoredValue.ts";
import * as StoredValueEntry from "../../src/pos/StoredValueEntry.ts";
import { AUD, company, money, show } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";

const forYear = { giftCardMonths: Option.some(12), storeCreditMonths: Option.none() };

/** A moment some minutes after the first of January, whose date is the day it is. */
const after = (minutes: number): Values.When => {
  const now = DateTime.add(DateTime.makeUnsafe("2027-01-01T00:00:00Z"), { minutes });
  return { now, today: CalendarDate.fromDateTime(now) };
};

const days = (count: number) => after(count * 24 * 60);

const sale = (number: number): EntityRef.EntityRef => ({
  entityKind: "Sale",
  entityId: String(number),
});

const cents = (amount: number) => Money.make(BigDecimal.make(BigInt(amount), 2), AUD);

const newCard = (amount: Money.Money, terms: Parameters<typeof Values.issued>[2] = forYear) =>
  Values.issued(
    {
      id: StoredValue.StoredValueId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
      companyId: company,
      kind: "gift-card",
      customerId: Option.none(),
      ending: Option.some("2BHD"),
      audit,
    },
    { amount },
    terms,
    after(0),
  );

/** Runs commands on a card in turn, and gives it as it is after them. */
const inTurn = (
  card: ReturnType<typeof newCard>,
  ...commands: ReadonlyArray<(value: StoredValue.StoredValue) => ReturnType<typeof newCard>>
) =>
  Effect.fromResult(
    Array.reduce(commands, card, (sofar, command) =>
      Result.flatMap(sofar, ({ next }) => command(next)),
    ),
  );

const codeOf = <A>(self: Effect.Effect<A, { readonly code: string }>) =>
  Effect.match(self, { onFailure: ({ code }) => code, onSuccess: () => "Accepted" });

/** Something that is asked of a card, some minutes after the last thing was. */
const Happening = Schema.Struct({
  what: Schema.Literals(["add", "hold", "release", "spend", "refund", "expire", "block"]),
  amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5_000 })),
  sale: Schema.Literals([1, 2, 3]),
  wait: Schema.Literals([0, 1, 10, 200_000]),
});

const Life = Arbitrary.schema(Schema.Array(Happening));

type Happening = typeof Happening.Type;

const happens = (
  value: StoredValue.StoredValue,
  { what, amount, sale: number }: Happening,
  when: Values.When,
) =>
  ({
    add: () => Values.added(value, { amount: cents(amount) }, forYear, when),
    hold: () => Values.held(value, { about: sale(number), amount: cents(amount) }, when),
    release: () => Result.succeed(Values.released(value, sale(number))),
    spend: () => Values.spent(value, sale(number)),
    refund: () => Values.refunded(value, { amount: cents(amount) }, when),
    expire: () =>
      Result.succeed(
        Option.getOrElse(Values.expired(value, when), () => Values.released(value, sale(9))),
      ),
    block: () => Result.succeed(Values.blocked(value, !value.isBlocked)),
  })[what]();

const sumOf = (amounts: ReadonlyArray<Money.Money>) =>
  BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount));

describe("stored value", () => {
  it.effect("is what was issued less what came off, and holds no more than that", () =>
    Effect.gen(function* () {
      const lives = yield* Arbitrary.sampleEffect(Life, { count: 200, seed: 42, size: 40 });
      const start = yield* inTurn(newCard(money("100")));
      const ends = Array.map(lives, (life) =>
        Array.reduce(
          life,
          { value: start.next, entries: start.entries, minutes: 0, isSound: true },
          ({ value, entries, minutes, isSound }, happening) => {
            const at = minutes + happening.wait;
            return Result.match(happens(value, happening, after(at)), {
              onFailure: () => ({ value, entries, minutes: at, isSound }),
              onSuccess: (changed) => ({
                value: changed.next,
                entries: [...entries, ...changed.entries],
                minutes: at,
                isSound:
                  isSound &&
                  BigDecimal.isLessThanOrEqualTo(
                    sumOf(Array.map(changed.next.holds, ({ amount }) => amount)),
                    changed.next.balance.amount,
                  ) &&
                  changed.next.isEmpty === Money.isZero(changed.next.balance),
              }),
            });
          },
        ),
      );
      expect(Array.every(ends, ({ isSound }) => isSound)).toBe(true);
      expect(Array.some(ends, ({ value }) => Money.isNegative(value.balance))).toBe(false);
      expect(Array.map(ends, ({ value }) => show(value.balance))).toEqual(
        Array.map(ends, ({ entries }) =>
          show(
            Money.make(
              BigDecimal.sumAll(
                Array.map(entries, ({ kind, amount }) =>
                  BigDecimal.multiply(
                    amount.amount,
                    BigDecimal.make(BigInt(StoredValueEntry.signOf(kind)), 0),
                  ),
                ),
              ),
              AUD,
            ),
          ),
        ),
      );
      // The draw reaches every kind of entry, or it would say nothing of them.
      expect(
        Array.dedupe(Array.flatMap(ends, ({ entries }) => Array.map(entries, ({ kind }) => kind))),
      ).toHaveLength(4);
    }),
  );

  it.effect("lets another sale take the money of a hold that lapsed, and not before", () =>
    Effect.gen(function* () {
      const hold =
        (number: number, amount: string, minutes: number) => (value: StoredValue.StoredValue) =>
          Values.held(value, { about: sale(number), amount: money(amount) }, after(minutes));
      const first = hold(1, "30", 0);
      const spend = (value: StoredValue.StoredValue) => Values.spent(value, sale(1));
      const card = newCard(money("50"));
      expect(yield* codeOf(inTurn(card, first, hold(2, "30", 14)))).toBe(
        "pos.insufficient-balance",
      );
      expect(yield* codeOf(inTurn(card, first, hold(2, "30", 15), spend))).toBe("pos.not-held");
      // The sale was slow, and nobody else came.
      expect(show((yield* inTurn(card, first, spend)).next.balance)).toBe("20 AUD");
      // The same sale again, for another amount.
      const { next } = yield* inTurn(card, first, hold(1, "50", 1));
      expect(Array.map(next.holds, ({ amount }) => show(amount))).toEqual(["50 AUD"]);
    }),
  );

  it.effect("pays a sale that held before the card was blocked or expired, and no later one", () =>
    Effect.gen(function* () {
      const hold = (number: number, when: Values.When) => (value: StoredValue.StoredValue) =>
        Values.held(value, { about: sale(number), amount: money("10") }, when);
      const block = (value: StoredValue.StoredValue) => Result.succeed(Values.blocked(value, true));
      const spend = (value: StoredValue.StoredValue) => Values.spent(value, sale(1));
      const card = newCard(money("50"));
      expect(yield* codeOf(inTurn(card, hold(1, after(0)), block, spend))).toBe("Accepted");
      expect(yield* codeOf(inTurn(card, block, hold(1, after(0))))).toBe("pos.blocked");
      expect(yield* codeOf(inTurn(card, hold(1, days(365))))).toBe("Accepted");
      expect(yield* codeOf(inTurn(card, hold(1, days(366))))).toBe("pos.expired");
      const pay = (value: StoredValue.StoredValue) =>
        Values.refunded(value, { amount: money("50") }, after(0));
      expect(yield* codeOf(inTurn(card, block, pay))).toBe("Accepted");
    }),
  );

  it.effect("lasts as long as new money does, and loses only what had expired", () =>
    Effect.gen(function* () {
      const add = (when: Values.When) => (value: StoredValue.StoredValue) =>
        Values.added(value, { amount: money("5") }, forYear, when);
      const renewed = yield* inTurn(newCard(money("50")), add(days(31)));
      expect([show(renewed.next.balance), renewed.next.expiresOn]).toEqual([
        "55 AUD",
        Option.some("2028-02-01"),
      ]);
      const late = yield* inTurn(newCard(money("50")), add(days(400)));
      expect(show(late.next.balance)).toBe("5 AUD");
      expect(Array.map(late.entries, ({ kind, amount }) => [kind, show(amount)])).toEqual([
        ["expired", "50 AUD"],
        ["issued", "5 AUD"],
      ]);
      const forEver = { giftCardMonths: Option.none(), storeCreditMonths: Option.none() };
      const unending = yield* inTurn(newCard(money("50"), forEver), add(days(31)));
      expect(unending.next.expiresOn).toEqual(Option.none());
    }),
  );
});

describe("a gift card's code", () => {
  it.effect("is read however it is typed, and kept as a digest", () =>
    Effect.gen(function* () {
      const code = yield* CardCode.generate;
      const text = Redacted.value(code);
      expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
      const typed = Redacted.make(
        ` ${text.toLowerCase().replaceAll("-", " ").replaceAll("0", "o").replaceAll("1", "l")}`,
      );
      const read = yield* Effect.fromOption(CardCode.normalise(typed));
      expect(Redacted.value(read)).toBe(text);
      expect(yield* CardCode.digestOf(read)).toBe(yield* CardCode.digestOf(code));
      expect(CardCode.normalise(Redacted.make(text.slice(0, -1)))).toEqual(Option.none());
      expect(CardCode.normalise(Redacted.make(`${text.slice(0, -1)}U`))).toEqual(Option.none());
    }).pipe(Effect.provide([Digest.layerWebCrypto, SecureRandom.layerWebCrypto])),
  );
});
