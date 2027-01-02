/**
 * Money that moved between a company and a customer: a payment the company
 * received, or a refund it made.
 *
 * It is a record of what has happened, however it happened: a bank transfer,
 * cash, or a card that a payment provider charged. Recording it makes a
 * receivable, which `Allocations` sets against what it paid for: a payment is
 * a `credit`, and a refund is `owed`, as the customer has the money again.
 *
 * See {@link RecordInput} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Allocation from "./Allocation.js";
import * as Receivable from "./Receivable.js";

/** The kind of entity a payment is: what errors, events, receivables and policies name. */
export const ENTITY = "CustomerPayment";

/** The kind of document that a company's `NumberSequence` numbers payments and refunds by. */
export const documentType: NumberSequence.DocumentType = NumberSequence.DocumentType.make(
  "receivables.customer-payment",
);

/** The id of a payment or a refund. */
export const CustomerPaymentId = Id.make("CustomerPaymentId");

/** The id of a payment or a refund. */
export type CustomerPaymentId = typeof CustomerPaymentId.Type;

/** A `payment` that the company received, or a `refund` that it made. */
export const Kind = Schema.Literals(["payment", "refund"]);

/** A payment, or a refund. */
export type Kind = typeof Kind.Type;

/** Whether it counts still. */
export const Status = Schema.Literals(["recorded", "voided"]);

/** Whether it counts still. */
export type Status = typeof Status.Type;

/** How money moves, in the host's own words: `bank-transfer`, `card`, `cash`. An account to post it to may depend on it. */
export const Method = Schema.String.check(Schema.isPattern(/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/)).check(
  Schema.isMaxLength(60),
);

/** How money moves. */
export type Method = typeof Method.Type;

/** What a payment is known by in the system that it came from, such as `stripe/pi_123`. */
export const ExternalKey = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255));

/** What a payment is known by in the system that it came from. */
export type ExternalKey = typeof ExternalKey.Type;

/** Money that a customer paid, or got back. */
export class CustomerPayment extends Schema.Class<
  CustomerPayment,
  { readonly brand: unique symbol }
>("@effect-biz/receivables/CustomerPayment/CustomerPayment")({
  /** Its id. */
  id: CustomerPaymentId,
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The customer. */
  customerId: Party.PartyId,
  /** Whether it was received, or paid back. */
  kind: Kind,
  /** The company's number for it. */
  number: NumberSequence.DocumentNumber,
  /** The day the money moved. */
  date: CalendarDate.CalendarDate,
  /** The currency it moved in. */
  currency: Currency.CurrencyCode,
  /** How much: above zero, of a refund too. */
  amount: Money.Money,
  /** What that came to in the company's base currency. */
  base: Money.Money,
  /** The rate that makes: one to one in the base currency. */
  rate: ExchangeRate.ExchangeRate,
  /** How it moved. */
  method: Method,
  /** What the customer was in the company's accounts when it was recorded, which says what account it is taken off. */
  accountCategory: Schema.OptionFromNullOr(Receivable.Text),
  /** What whoever paid wrote with it, or the bank. */
  reference: Schema.OptionFromNullOr(Receivable.Text),
  /** What it is known by in the system that it came from. */
  externalKey: Schema.OptionFromNullOr(ExternalKey),
  /** Whether it counts still. */
  status: Status,
  /** That it was voided. */
  voided: Schema.OptionFromNullOr(Receivable.TakenBack),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a payment's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
 *
 * console.log(CustomerPayment.statusOf({ voided: Option.none() })); // "recorded"
 * ```
 */
export const statusOf = ({ voided }: Pick<CustomerPayment, "voided">): Status =>
  Option.isSome(voided) ? "voided" : "recorded";

/** Some of a payment or a refund, and the receivable that it is for. */
export const Part = Schema.Struct({
  /** What a payment pays, or the credit that a refund pays back. */
  receivableId: Receivable.ReceivableId,
  /** How much: all that is left of the lesser unless given. */
  amount: Schema.optionalKey(Allocation.Amount),
});

/** Some of a payment or a refund, and what it is for. */
export type Part = typeof Part.Type;

/** What a payment or a refund is for: the receivables given, or `earliest-due` for whatever is open, one after another. */
export const AllocatedTo = Schema.Union([
  Schema.Literal("earliest-due"),
  Schema.Array(Part).check(Schema.isMaxLength(200)),
]);

/** What a payment or a refund is for. */
export type AllocatedTo = typeof AllocatedTo.Type;

/**
 * What to record of a payment or a refund.
 *
 * @example
 * ```ts
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import type * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
 *
 * const input: CustomerPayment.RecordInput = {
 *   customerId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
 *   amount: Money.make(Decimal.make("250"), Currency.make("AUD")),
 *   method: "bank-transfer",
 *   reference: "INV-0042",
 *   allocatedTo: "earliest-due",
 * };
 * console.log(input.method); // "bank-transfer"
 * ```
 */
export const RecordInput = Schema.Struct({
  /** The customer. */
  customerId: Party.PartyId,
  /** How much. */
  amount: Allocation.Amount,
  /** What it came to in the company's base currency, as the bank has it: worked out at the day's rate unless given. */
  base: Schema.optionalKey(Allocation.Amount),
  /** The day the money moved: today unless given. */
  date: Schema.optionalKey(CalendarDate.CalendarDate),
  /** How it moved. */
  method: Method,
  /** What whoever paid wrote with it, or the bank. */
  reference: Schema.optionalKey(Receivable.Text),
  /** What it is known by in the system that it came from. Two with one key are the same payment, recorded once. */
  externalKey: Schema.optionalKey(ExternalKey),
  /** What it is for. Nothing unless given: it stays on the customer's account. */
  allocatedTo: Schema.optionalKey(AllocatedTo),
});

/** What to record of a payment or a refund. */
export type RecordInput = typeof RecordInput.Type;

/** How to void a payment or a refund. */
export const VoidInput = Schema.Struct({
  /** The day it counts from: today unless given, and never before its own. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** How to void a payment or a refund. */
export type VoidInput = typeof VoidInput.Type;

/** Which payments and refunds to find: those that meet every condition given. */
export type CustomerPaymentQuery = Query.Query<CustomerPayment>;
