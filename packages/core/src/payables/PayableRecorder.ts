/**
 * How another module says what the company owes: net pay, an expense claim, or
 * any document of the host's own. It is for modules and the host's code, and is
 * not on HTTP or RPC, as whoever calls it has money paid out.
 *
 * Supplier bills need no call: the provider's `BillsLink` follows them.
 *
 * See {@link PayableRecorder} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as EntityRef from "../EntityRef.js";
import { authorizing, refuseIf, validated } from "../internal/service.js";
import * as Money from "../Money.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import type * as Tenancy from "../Tenancy.js";
import * as Payable from "./Payable.js";
import { actions } from "./Payables.js";

/** An instalment of what a document owes. */
export const Instalment = Schema.Struct({
  /** How much: above zero, of a credit too. */
  amount: Money.Money,
  /** The day by which it is to be paid. */
  dueOn: CalendarDate.CalendarDate,
});

/** An instalment of what a document owes. */
export type Instalment = typeof Instalment.Type;

/** What a document owes somebody. */
export const RecordInput = Schema.Struct({
  /** The document: its kind, such as `Payslip`, and its id. */
  ...EntityRef.fields,
  /** Who is to be paid. */
  payeeId: Party.PartyId,
  /** Whether it is owed, or a credit that takes something off: owed unless given. */
  kind: Schema.optionalKey(Payable.Kind),
  /** The company's own number for the document. */
  number: Payable.Text,
  /** What a payment of it quotes: the number unless given. */
  reference: Schema.optionalKey(Payable.Text),
  /**
   * What the payee is in the company's accounts, if that had a say in the
   * account that the document was posted to: its payment is posted with it.
   */
  accountCategory: Schema.optionalKey(Payable.Text),
  /** The day it is owed from. */
  date: CalendarDate.CalendarDate,
  /** What is due, and when: all in one currency. */
  instalments: Schema.NonEmptyArray(Instalment),
  /** What all of them come to in the company's base currency, as it is in the ledger. */
  base: Money.Money,
});

/** What a document owes somebody. */
export type RecordInput = typeof RecordInput.Type;

/** A document that was taken back. */
export const CancelInput = Schema.Struct({
  ...EntityRef.fields,
  /** The day it counts from: today, where the company is, unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** A document that was taken back. */
export type CancelInput = typeof CancelInput.Type;

/** What recording gives: the document's payables, one for each instalment. */
type Recorded = Effect.Effect<
  ReadonlyArray<Payable.Payable>,
  Parties.CommandError | BizError.BusinessRuleViolation,
  Parties.CallContext | Tenancy.CompanyContext
>;

/** The recorder's methods. Both take `payable:record`, on `Payable::"*"`. */
export interface Service {
  /**
   * Records what a document of the current company owes. One that was recorded
   * before gives the payables there are, whatever the rest of the input says.
   * Each amount is above zero, all are of one currency, and `base` is of the
   * company's own (`payables.wrong-base`), and the same where the two are one.
   * It reads the payee as the caller, who needs `party:read`.
   */
  readonly record: (input: RecordInput) => Recorded;
  /**
   * Says that a document owes nothing any more, as it was taken back. What
   * was paid of it is a payable of its own, the other way around. A document
   * that is not recorded yet is `NotFound`: events may arrive out of order, so
   * try again later.
   */
  readonly cancel: (input: CancelInput) => Recorded;
}

/**
 * The {@link PayableRecorder} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import type * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as PayableRecorder from "@thomasfosterau/effect-biz/payables/PayableRecorder";
 * import type * as Party from "@thomasfosterau/effect-biz/party/Party";
 *
 * // In a subscriber to the event of a claim that was approved, say.
 * export const reimburse = (id: string, payeeId: Party.PartyId, amount: Money.Money) =>
 *   PayableRecorder.PayableRecorder.use((recorder) =>
 *     recorder.record({
 *       entityKind: "ExpenseClaim",
 *       entityId: id,
 *       payeeId,
 *       number: "EXP-12",
 *       date: CalendarDate.CalendarDate.make("2026-07-01"),
 *       instalments: [{ amount, dueOn: CalendarDate.CalendarDate.make("2026-07-08") }],
 *       base: amount,
 *     }),
 *   );
 *
 * console.log(Effect.isEffect(PayableRecorder.PayableRecorder)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PayableRecorder extends Context.Service<PayableRecorder, Service>()(
  "@effect-biz/payables/PayableRecorder/PayableRecorder",
) {}

/** What a provider writes of {@link PayableRecorder}. */
export type Implementation = Service;

/** A payable that is for another is made by the module alone. */
const checkKind = ({ entityKind }: EntityRef.EntityRef) =>
  refuseIf(entityKind === Payable.ENTITY, () =>
    BizError.invalid(["entityKind"], "What is owed is for a document, not for a payable"),
  );

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      record: Effect.fn("PayableRecorder.record")(function* (raw) {
        const input = yield* validated(RecordInput, raw);
        yield* checkKind(input);
        yield* authorize("record", "*");
        return yield* provider.record(input);
      }),
      cancel: Effect.fn("PayableRecorder.cancel")(function* (raw) {
        const input = yield* validated(CancelInput, raw);
        yield* checkKind(input);
        yield* authorize("record", "*");
        return yield* provider.cancel(input);
      }),
    };
  });
