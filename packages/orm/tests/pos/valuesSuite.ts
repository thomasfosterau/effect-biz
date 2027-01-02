import { layer } from "@effect/vitest";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as StoredValue from "@thomasfosterau/effect-biz/pos/StoredValue";
import * as StoredValueEvent from "@thomasfosterau/effect-biz/pos/StoredValueEvent";
import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Inspectable from "effect/Inspectable";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as PosSubscriber from "../../src/pos/PosSubscriber.ts";
import type { On } from "../databases.ts";
import { inCompany, money, refusalOf, show, takeEvents } from "../inventory/fixtures.ts";
import { day, handleAll, newCustomer } from "../sales/fixtures.ts";
import { servicesOn } from "./suite.ts";

const sale = (entityId: string): EntityRef.EntityRef => ({ entityKind: "Sale", entityId });

const allEvents = {
  Issued: StoredValueEvent.Issued,
  Spent: StoredValueEvent.Spent,
  Refunded: StoredValueEvent.Refunded,
  Expired: StoredValueEvent.Expired,
  Blocked: StoredValueEvent.Blocked,
  Unblocked: StoredValueEvent.Unblocked,
};

/** What is left on one, as it is stored. */
const balanceOf = (id: StoredValue.StoredValueId) =>
  StoredValues.StoredValues.use((values) =>
    Effect.map(values.get(id), ({ balance }) => show(balance)),
  );

const entriesOf = (id: StoredValue.StoredValueId) =>
  StoredValues.StoredValues.use((values) =>
    Effect.map(values.entries({ eq: { storedValueId: id } }), ({ items }) =>
      Array.map(items, ({ kind, amount }) => `${kind} ${show(amount)}`),
    ),
  );

/** Every rule of gift cards and store credit that needs a database, on one. */
export const valuesSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(
    `gift cards and store credit, ${name}`,
    (it) => {
      it.effect("never spends a card's money twice, at however many tills at once", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const values = yield* StoredValues.StoredValues;
          const { card, code } = yield* values.issueCard({ amount: money("50") });
          const buy = Effect.fnUntraced(function* (number: string) {
            yield* values.hold(card.id, { about: sale(number), amount: money("30"), code });
            return yield* values.spend(card.id, sale(number));
          });
          const outcomes = yield* Effect.forEach(
            ["1", "2", "3"],
            (number) => refusalOf(buy(number)),
            { concurrency: "unbounded" },
          ).pipe(TestClock.withLive);
          expect(Array.sort(outcomes, Order.String)).toEqual([
            "Accepted",
            "pos.insufficient-balance",
            "pos.insufficient-balance",
          ]);
          expect(yield* balanceOf(card.id)).toBe("20 AUD");
          expect(yield* entriesOf(card.id)).toEqual(["issued 50 AUD", "spent 30 AUD"]);
        }).pipe(inCompany),
      );

      it.effect("pays a sale once, however often it is sent, and gives back what was not", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const values = yield* StoredValues.StoredValues;
          const { card, code } = yield* values.issueCard({ amount: money("50"), about: sale("0") });
          const hold = (number: string, amount: string) =>
            values.hold(card.id, { about: sale(number), amount: money(amount), code });
          yield* hold("1", "20");
          yield* values.spend(card.id, sale("1"));
          const again = yield* values.spend(card.id, sale("1"));
          expect(show(again.balance)).toBe("30 AUD");
          expect(yield* refusalOf(hold("1", "20"))).toBe("pos.already-spent");

          yield* hold("2", "30");
          expect(yield* refusalOf(hold("3", "1"))).toBe("pos.insufficient-balance");
          yield* values.release(card.id, sale("2"));
          yield* values.release(card.id, sale("2"));
          expect(yield* refusalOf(values.spend(card.id, sale("2")))).toBe("pos.not-held");
          yield* hold("3", "30");
          const empty = yield* values.spend(card.id, sale("3"));
          expect(empty.isEmpty).toBe(true);
          // Goods of the first sale come back.
          yield* values.add(card.id, { amount: money("20"), about: sale("1") });
          yield* values.refund(card.id, { amount: money("5.50") });
          expect(yield* balanceOf(card.id)).toBe("14.5 AUD");
          expect(yield* entriesOf(card.id)).toEqual([
            "issued 50 AUD",
            "spent 20 AUD",
            "spent 30 AUD",
            "issued 20 AUD",
            "refunded 5.5 AUD",
          ]);
          const { items } = yield* values.entries({ eq: { entityKind: "Sale", entityId: "0" } });
          expect(Array.map(items, ({ storedValueId }) => storedValueId)).toEqual([card.id]);
        }).pipe(inCompany),
      );

      it.effect("finds a card by its whole code alone, and says the code to nobody", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const values = yield* StoredValues.StoredValues;
          const { card, code } = yield* values.issueCard({ amount: money("50") });
          const other = yield* values.issueCard({ amount: money("50") });
          const text = Redacted.value(code);
          const typed = Redacted.make(text.toLowerCase().replaceAll("-", " "));
          expect((yield* values.lookUp(typed)).id).toBe(card.id);
          const about = sale("1");
          const amount = money("1");
          const refused = yield* Effect.forEach(
            [
              values.lookUp(Redacted.make(text.slice(0, -1))),
              values.lookUp(Redacted.make(`${text}${text}${text}${text}${text}${text}`)),
              values.hold(card.id, { about, amount }),
              values.hold(card.id, { about, amount, code: other.code }),
            ],
            Effect.flip,
            { concurrency: 1 },
          );
          expect(
            Array.map(refused, (error) => ("code" in error ? error.code : error._tag)),
          ).toEqual([
            "pos.unknown-code",
            "ValidationError",
            "pos.unknown-code",
            "pos.unknown-code",
          ]);
          yield* values.block(card.id);
          const said = Inspectable.toStringUnknown([refused, yield* takeEvents(allEvents), card]);
          expect(said).not.toContain(text.slice(0, 9));
          expect(said).not.toContain(text.replaceAll("-", "").slice(0, 8));
          expect(card.ending).toEqual(Option.some(text.slice(-4)));
        }).pipe(inCompany),
      );

      it.effect("expires nothing until the company says so, and then what no sale holds", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const values = yield* StoredValues.StoredValues;
          const expiry = yield* StoredValueExpiry.StoredValueExpiry;
          const unending = yield* values.issueCard({ amount: money("50") });
          expect(unending.card.expiresOn).toEqual(Option.none());
          yield* expiry.configure({ giftCardMonths: Option.some(1) });
          yield* expiry.configure({ storeCreditMonths: Option.some(2) });
          const settings = yield* Effect.fromOption(yield* expiry.get);
          expect([settings.giftCardMonths, settings.storeCreditMonths]).toEqual([
            Option.some(1),
            Option.some(2),
          ]);
          const spare = yield* values.issueCard({ amount: money("10") });
          const held = yield* values.issueCard({ amount: money("20") });
          expect(Option.isSome(held.card.expiresOn)).toBe(true);
          expect(yield* values.expireDue).toEqual([]);

          // To the end of the day, in a company that is not on UTC.
          yield* TestClock.adjust("30 days");
          yield* values.hold(held.card.id, {
            about: sale("1"),
            amount: money("20"),
            code: held.code,
          });
          expect(yield* values.expireDue).toEqual([]);
          yield* TestClock.adjust("3 days");
          expect(Array.sort(yield* values.expireDue, Order.String)).toEqual(
            Array.sort([spare.card.id, held.card.id], Order.String),
          );
          expect(yield* values.expireDue).toEqual([]);
          expect([yield* balanceOf(unending.card.id), yield* balanceOf(spare.card.id)]).toEqual([
            "50 AUD",
            "0 AUD",
          ]);
          expect(yield* entriesOf(spare.card.id)).toEqual(["issued 10 AUD", "expired 10 AUD"]);
          expect((yield* values.find({ expiresBy: day("2999-01-01") })).items).toHaveLength(2);
        }).pipe(inCompany),
      );

      it.effect("gives a customer credit, which goes with them when they are merged", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const values = yield* StoredValues.StoredValues;
          const parties = yield* Parties.Parties;
          const jane = yield* newCustomer("Jane");
          const janet = yield* newCustomer("Janet");
          const credit = yield* values.giveCredit({ customerId: janet, amount: money("15") });
          yield* parties.merge(jane, [janet]);
          yield* Effect.flatMap(PosSubscriber.repointMerged, handleAll);
          const { items } = yield* values.find({ customerIds: [jane] });
          expect(Array.map(items, ({ id }) => id)).toEqual([credit.id]);
          // A credit has no code: its customer is known.
          yield* values.hold(credit.id, { about: sale("1"), amount: money("15") });
          yield* values.spend(credit.id, sale("1"));
          expect(yield* balanceOf(credit.id)).toBe("0 AUD");

          yield* parties.archive(jane);
          const late = values.giveCredit({ customerId: jane, amount: money("1") });
          expect(yield* refusalOf(late)).toBe("ValidationError");
        }).pipe(inCompany),
      );
    },
  );
