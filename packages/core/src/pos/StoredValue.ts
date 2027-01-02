/**
 * Stored value: money that a company owes somebody in goods. It is a gift
 * card, which whoever has its code may spend, or a customer's store credit.
 *
 * Its balance is the sum of its entries (`./StoredValueEntry`), and never
 * below zero. A sale holds what it is to spend first, so that two tills can't
 * spend the same money: {@link availableAt} is what is left to hold.
 *
 * See {@link availableAt} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as CardCode from "./CardCode.js";
import * as CashMovement from "./CashMovement.js";

/** The kind of entity it is: what errors, events and policies name. */
export const ENTITY = "StoredValue";

/** The id of a card or a credit. It is not a card's code, and spends nothing. */
export const StoredValueId = Id.make("StoredValueId");

/** The id of a card or a credit. */
export type StoredValueId = typeof StoredValueId.Type;

/** Whether whoever has its code may spend it, or one customer. */
export const Kind = Schema.Literals(["gift-card", "store-credit"]);

/** Whether whoever has its code may spend it, or one customer. */
export type Kind = typeof Kind.Type;

/** Money that is set aside for a sale until it is spent or released. */
export const Hold = Schema.Struct({
  /** What it is held for, such as a sale. Each has one hold at most. */
  ...EntityRef.fields,
  /** How much: above zero. */
  amount: Money.Money,
  /** When it lapses: from then on, another sale may take the money. */
  until: Schema.DateTimeUtcFromString,
});

/** Money that is set aside for a sale. */
export type Hold = typeof Hold.Type;

/** A gift card, or a customer's store credit. */
export class StoredValue extends Schema.Class<StoredValue, { readonly brand: unique symbol }>(
  "@effect-biz/pos/StoredValue/StoredValue",
)({
  /** Its id. */
  id: StoredValueId,
  /** The company that owes it. */
  companyId: Tenancy.CompanyId,
  /** Which of the two it is. */
  kind: Kind,
  /** Whose store credit it is: nobody's for a gift card. */
  customerId: Schema.OptionFromNullOr(Party.PartyId),
  /** The last characters of a gift card's code, to tell cards apart by. */
  ending: Schema.OptionFromNullOr(CardCode.Ending),
  /** The currency of every amount. */
  currency: Currency.CurrencyCode,
  /** What is left: what was issued, less what was spent, refunded and expired. */
  balance: Money.Money,
  /** Whether nothing is left. */
  isEmpty: Schema.Boolean,
  /** What is set aside of the balance. Together they are never more than it. */
  holds: Schema.Array(Hold),
  /** The last day it may be spent, in the company's time zone, if it has one. */
  expiresOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Whether nobody may spend it for now, such as a card that was lost. */
  isBlocked: Schema.Boolean,
  /** Who issued it, who changed it last, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** An amount above zero. */
const Amount = CashMovement.MoveInput.fields.amount;

/** What issuing a gift card takes, and what adding to a card or credit does. */
export const IssueInput = Schema.Struct({
  /** How much: above zero. */
  amount: Amount,
  /** What it is for, such as the sale that sold the card. */
  about: Schema.optionalKey(EntityRef.EntityRef),
});

/** What issuing a gift card takes, and what adding to a card or credit does. */
export type IssueInput = typeof IssueInput.Type;

/** What giving a customer store credit takes. */
export const GiveInput = Schema.Struct({
  /** The customer. */
  customerId: Party.PartyId,
  ...IssueInput.fields,
});

/** What giving a customer store credit takes. */
export type GiveInput = typeof GiveInput.Type;

/** What holding an amount for a sale takes. */
export const HoldInput = Schema.Struct({
  /** The sale it is for. */
  about: EntityRef.EntityRef,
  /** How much: above zero, in the currency of the card or credit. */
  amount: Amount,
  /** The code of a gift card, which can't be held without it. */
  code: Schema.optionalKey(CardCode.Given),
});

/** What holding an amount for a sale takes. */
export type HoldInput = typeof HoldInput.Type;

/** A gift card that was just issued, with its code. */
export const IssuedCard = Schema.Struct({
  /** The card. */
  card: StoredValue,
  /** Its code, to print or send. Nothing can say it again. */
  code: Schema.RedactedFromValue(Schema.String),
});

/** A gift card that was just issued, with its code. */
export type IssuedCard = typeof IssuedCard.Type;

/** Which to find: those that meet every condition given. */
export interface StoredValueQuery extends Query.Query<StoredValue> {
  /** Those of any of these customers. */
  readonly customerIds?: ReadonlyArray<Party.PartyId>;
  /** Those whose last day is this one, or before it. */
  readonly expiresBy?: CalendarDate.CalendarDate;
}

/**
 * What may still be held or paid out at a moment: the balance, less the holds
 * that have not lapsed. It says nothing of whether it is blocked or expired.
 *
 * @example
 * ```ts
 * import { BigDecimal, DateTime } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as StoredValue from "@thomasfosterau/effect-biz/pos/StoredValue";
 *
 * const currency = Currency.make("AUD");
 * const aud = (amount: string) => Money.make(Decimal.make(amount), currency);
 * const until = DateTime.makeUnsafe("2027-01-02T03:15:00Z");
 * const card = {
 *   currency,
 *   balance: aud("50"),
 *   holds: [{ entityKind: "Sale", entityId: "17", amount: aud("30"), until }],
 * };
 * const at = (moment: string) =>
 *   BigDecimal.format(StoredValue.availableAt(card, DateTime.makeUnsafe(moment)).amount);
 * console.log(at("2027-01-02T03:00:00Z"), at("2027-01-02T04:00:00Z")); // 20 50
 * ```
 */
export const availableAt = (
  { balance, currency, holds }: Pick<StoredValue, "balance" | "currency" | "holds">,
  at: DateTime.DateTime,
): Money.Money => {
  const live = Array.filter(holds, ({ until }) => DateTime.isGreaterThan(until, at));
  const held = BigDecimal.sumAll(Array.map(live, ({ amount }) => amount.amount));

  return Money.make(BigDecimal.subtract(balance.amount, held), currency);
};

/** Whether its last day is before a day. */
export const isExpiredOn = (
  { expiresOn }: Pick<StoredValue, "expiresOn">,
  day: CalendarDate.CalendarDate,
): boolean => Option.exists(expiresOn, (last) => last < day);
