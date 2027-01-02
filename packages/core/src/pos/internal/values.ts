/** What happens to a gift card or a store credit. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import type * as EntityRef from "../../EntityRef.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as ExpirySettings from "../ExpirySettings.js";
import * as StoredValue from "../StoredValue.js";
import type * as StoredValueEntry from "../StoredValueEntry.js";
import * as StoredValueEvent from "../StoredValueEvent.js";
import { inCoins, violation } from "./tills.js";

type Fallible<A> = Result.Result<A, BizError.BusinessRuleViolation>;

/** What is written of an entry, but for who and when. */
export type Noted = Pick<
  StoredValueEntry.StoredValueEntry,
  "kind" | "amount" | "entityKind" | "entityId"
>;

/** What a command comes to: the card or credit as it is next, its events, and its entries. */
export interface Changed extends Decided<StoredValue.StoredValue> {
  readonly entries: ReadonlyArray<Noted>;
}

/** When something happens: the moment, and the day it is in the company's time zone. */
export interface When {
  readonly now: DateTime.Utc;
  readonly today: CalendarDate.CalendarDate;
}

/** How long a hold lasts, unless it is renewed: a customer is at the till meanwhile. */
const HOLD_MINUTES = 15;

const eventOf = {
  issued: StoredValueEvent.Issued,
  spent: StoredValueEvent.Spent,
  refunded: StoredValueEvent.Refunded,
  expired: StoredValueEvent.Expired,
};

const entry = (
  { id }: Pick<StoredValue.StoredValue, "id">,
  kind: StoredValueEntry.Kind,
  amount: Money.Money,
  about: EntityRef.EntityRef = { entityKind: StoredValue.ENTITY, entityId: id },
): Noted => ({ kind, amount, ...about });

/** A card or credit with fields changed, and whether it is empty to match its balance. */
const revised = (
  value: StoredValue.StoredValue,
  changes: Partial<Pick<StoredValue.StoredValue, "balance" | "holds" | "expiresOn" | "isBlocked">>,
) => {
  const fields = { ...fieldsOf(value), ...changes };
  return new StoredValue.StoredValue({ ...fields, isEmpty: Money.isZero(fields.balance) });
};

/** A change with an event for each of its entries. */
const changed = (next: StoredValue.StoredValue, entries: ReadonlyArray<Noted>): Changed => ({
  next,
  entries,
  events: Array.map(entries, ({ kind, amount, entityKind, entityId }) =>
    happened(eventOf[kind], {
      ...StoredValueEvent.payloadOf(next),
      amount,
      about: { entityKind, entityId },
    }),
  ),
});

/** The last day of money that is put on something today. */
const lastDay = (
  kind: StoredValue.Kind,
  {
    giftCardMonths,
    storeCreditMonths,
  }: Pick<ExpirySettings.ExpirySettings, "giftCardMonths" | "storeCreditMonths">,
  { today }: When,
) =>
  Option.map(kind === "gift-card" ? giftCardMonths : storeCreditMonths, (months) =>
    CalendarDate.addMonths(today, months),
  );

type Terms = Parameters<typeof lastDay>[1];

/** A new card or credit, with money on it. */
export const issued = (
  facts: Pick<
    StoredValue.StoredValue,
    "id" | "companyId" | "kind" | "customerId" | "ending" | "audit"
  >,
  { amount, about }: StoredValue.IssueInput,
  terms: Terms,
  when: When,
): Fallible<Changed> =>
  Result.map(inCoins(amount.currency, amount), (given) =>
    changed(
      new StoredValue.StoredValue({
        ...facts,
        currency: given.currency,
        balance: given,
        isEmpty: false,
        holds: [],
        expiresOn: lastDay(facts.kind, terms, when),
        isBlocked: false,
      }),
      [entry(facts, "issued", given, about)],
    ),
  );

const isFor =
  ({ entityKind, entityId }: EntityRef.EntityRef) =>
  (hold: StoredValue.Hold) =>
    hold.entityKind === entityKind && hold.entityId === entityId;

const live = (holds: StoredValue.StoredValue["holds"], { now }: When) =>
  Array.filter(holds, ({ until }) => DateTime.isGreaterThan(until, now));

/** The later of two days. */
const later = Order.max<CalendarDate.CalendarDate>(Order.String);

/**
 * A card or credit with more money on it, which lasts as long as new money
 * does and never less than it had. What was left on one that had expired is
 * lost first, unless a sale is still holding it.
 */
export const added = (
  value: StoredValue.StoredValue,
  { amount, about }: StoredValue.IssueInput,
  terms: Terms,
  when: When,
): Fallible<Changed> =>
  Result.gen(function* () {
    const given = yield* inCoins(value.currency, amount);
    const lapsed = expired(value, when);
    const before = Option.match(lapsed, { onNone: () => value, onSome: ({ next }) => next });
    const next = revised(before, {
      balance: yield* Money.add(before.balance, given),
      // For ever if either is: `None` is no last day.
      expiresOn: Option.zipWith(value.expiresOn, lastDay(value.kind, terms, when), later),
    });

    return changed(next, [
      ...Option.match(lapsed, { onNone: () => [], onSome: ({ entries }) => entries }),
      entry(value, "issued", given, about),
    ]);
  });

/** Refuses what the money that is free can't cover. It doesn't say how much there is. */
const covering = (value: StoredValue.StoredValue, amount: Money.Money, { now }: When) =>
  Result.flatMap(Money.subtract(StoredValue.availableAt(value, now), amount), (left) =>
    Money.isNegative(left)
      ? Result.fail(
          violation("insufficient-balance", "There is not enough left on it", {
            storedValueId: value.id,
          }),
        )
      : Result.succeed(left),
  );

const spendable = (value: StoredValue.StoredValue, { today }: When): Fallible<void> => {
  const details = { storedValueId: value.id };
  if (value.isBlocked) return Result.fail(violation("blocked", "It is blocked", details));
  return StoredValue.isExpiredOn(value, today)
    ? Result.fail(violation("expired", "Its last day has passed", details))
    : Result.succeed(undefined);
};

/** A card or credit with an amount set aside for a document, in place of what was set aside for it. */
export const held = (
  value: StoredValue.StoredValue,
  { about, amount }: Pick<StoredValue.HoldInput, "about" | "amount">,
  when: When,
): Fallible<Changed> =>
  Result.gen(function* () {
    yield* spendable(value, when);
    const given = yield* inCoins(value.currency, amount);
    // Those that lapsed go, so that all there are never come to more than the balance.
    const others = Array.filter(live(value.holds, when), (hold) => !isFor(about)(hold));
    const free = revised(value, { holds: others });
    yield* covering(free, given, when);
    const until = DateTime.add(when.now, { minutes: HOLD_MINUTES });

    return changed(revised(free, { holds: [...others, { ...about, amount: given, until }] }), []);
  });

/** A card or credit with nothing set aside for a document. */
export const released = (value: StoredValue.StoredValue, about: EntityRef.EntityRef): Changed =>
  Array.some(value.holds, isFor(about))
    ? changed(
        revised(value, { holds: Array.filter(value.holds, (hold) => !isFor(about)(hold)) }),
        [],
      )
    : changed(value, []);

/**
 * A card or credit once it paid what was set aside for a document. A hold that
 * lapsed still pays while no other took its money, and so does one that was
 * made before the card was blocked or expired: the goods are sold.
 */
export const spent = (
  value: StoredValue.StoredValue,
  about: EntityRef.EntityRef,
): Fallible<Changed> =>
  Result.gen(function* () {
    const { amount } = yield* Result.fromOption(Array.findFirst(value.holds, isFor(about)), () =>
      violation("not-held", "Nothing on it is held for the document", { storedValueId: value.id }),
    );
    const { next } = released(value, about);
    const balance = yield* Money.subtract(value.balance, amount);

    return changed(revised(next, { balance }), [entry(value, "spent", amount, about)]);
  });

/** A card or credit once some of it was paid out as money. */
export const refunded = (
  value: StoredValue.StoredValue,
  { amount, about }: StoredValue.IssueInput,
  when: When,
): Fallible<Changed> =>
  Result.gen(function* () {
    // A blocked one may be paid out: that is how a lost card is made good.
    yield* spendable(revised(value, { isBlocked: false }), when);
    const given = yield* inCoins(value.currency, amount);
    yield* covering(value, given, when);

    return changed(
      revised(value, {
        balance: yield* Money.subtract(value.balance, given),
        holds: live(value.holds, when),
      }),
      [entry(value, "refunded", given, about)],
    );
  });

/** A card or credit whose last day passed, with what no sale is holding lost: `None` when there is none of it. */
export const expired = (value: StoredValue.StoredValue, when: When): Option.Option<Changed> => {
  const lost = StoredValue.availableAt(value, when.now);
  const holds = live(value.holds, when);

  return StoredValue.isExpiredOn(value, when.today) && !Money.isZero(lost)
    ? Option.map(Result.getSuccess(Money.subtract(value.balance, lost)), (balance) =>
        changed(revised(value, { balance, holds }), [entry(value, "expired", lost)]),
      )
    : Option.none();
};

/** A card or credit that nobody may spend, or may again. */
export const blocked = (value: StoredValue.StoredValue, isBlocked: boolean): Changed => {
  const next = revised(value, { isBlocked });
  const event = isBlocked ? StoredValueEvent.Blocked : StoredValueEvent.Unblocked;
  return { next, entries: [], events: [happened(event, StoredValueEvent.payloadOf(next))] };
};
