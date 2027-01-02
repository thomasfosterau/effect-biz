/**
 * Works out the current company's activity statement from the documents that
 * its invoicing and bills keep, and on the cash basis from what
 * its receivables and payables say was paid of them.
 *
 * See {@link prepare} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as BizError from "../BizError.js";
import * as Bills from "../bills/Bills.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import type * as CrudInternal from "../internal/crud.js";
import { dateAt, everyPage, validated } from "../internal/service.js";
import * as CreditNotes from "../invoicing/CreditNotes.js";
import * as Invoices from "../invoicing/Invoices.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import type * as PaymentBatches from "../payables/PaymentBatches.js";
import type * as Payables from "../payables/Payables.js";
import type * as Allocations from "../receivables/Allocations.js";
import type * as Receivables from "../receivables/Receivables.js";
import * as ActivityStatement from "./ActivityStatement.js";
import type * as GstCodes from "./GstCodes.js";
import * as Settlements from "./internal/settlements.js";

/** What {@link prepare} may also be told. */
export interface Options {
  /** Where each tax code is reported: those of `./GstCodes` unless given. */
  readonly labels?: GstCodes.Labels;
}

/** How long a GST credit can be claimed for: ato.gov.au, "When you can claim a GST credit". */
const claimableMonths = 48;

/** From which day something may count that came too late for the statement before. */
const sinceOf = ({ from, previousLodgedAt }: ActivityStatement.Terms) =>
  previousLodgedAt === undefined ? from : CalendarDate.addMonths(from, -claimableMonths);

/** Which documents to find, of any kind. */
interface Wanted {
  readonly eq: { readonly companyId: Tenancy.CompanyId; readonly status?: "voided" };
  readonly range: { readonly date: Query.Range<CalendarDate.CalendarDate> };
  readonly archived: "include";
}

/**
 * Every document that may count in a period: those dated in it, those dated
 * before it that are voided, and, where something may have come too late for
 * the statement before, those dated up to four years before.
 */
const documentsOf = <A, E, R>(
  find: (query: Wanted, request: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  companyId: Tenancy.CompanyId,
  terms: ActivityStatement.Terms,
): Effect.Effect<ReadonlyArray<A>, E, R> => {
  const since = sinceOf(terms);
  const wanted: ReadonlyArray<Wanted> = [
    { eq: { companyId }, range: { date: { gte: since, lte: terms.to } }, archived: "include" },
    { eq: { companyId, status: "voided" }, range: { date: { lt: since } }, archived: "include" },
  ];
  return Effect.map(
    Effect.forEach(wanted, (query) => everyPage((page) => find(query, page)), { concurrency: 1 }),
    Array.flatten,
  );
};

/** What every statement is read from. */
type Documented =
  | Invoices.Invoices
  | CreditNotes.CreditNotes
  | Bills.Bills
  | Company.CompanyRepository
  | CrudInternal.CallContext
  | Tenancy.CompanyContext;

type Prepared<R> = Effect.Effect<
  ActivityStatement.ActivityStatement,
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation,
  R
>;

/**
 * The GST figures of the current company for a period, as
 * `ActivityStatement.make` works them out, on the accruals basis. Nothing is kept or lodged: keep
 * what you lodge, and when, and give it as `previousLodgedAt` next time.
 *
 * The caller has to be allowed to do `invoice:list`, `credit-note:list` and
 * `bill:list`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as ActivityStatement from "@thomasfosterau/effect-biz/au/ActivityStatement";
 * import * as ActivityStatements from "@thomasfosterau/effect-biz/au/ActivityStatements";
 *
 * export const gstOnSales = ActivityStatements.prepare({
 *   from: CalendarDate.CalendarDate.make("2026-07-01"),
 *   to: CalendarDate.CalendarDate.make("2026-09-30"),
 * }).pipe(Effect.map((statement) => ActivityStatement.figure(statement, "1A").reported));
 *
 * console.log(Effect.isEffect(gstOnSales)); // true
 * ```
 */
export const prepare: (terms: ActivityStatement.Terms, options?: Options) => Prepared<Documented> =
  Effect.fn("ActivityStatements.prepare")(function* (raw, { labels } = {}) {
    const terms = yield* validated(ActivityStatement.Terms, raw);
    const invoices = yield* Invoices.Invoices;
    const creditNotes = yield* CreditNotes.CreditNotes;
    const bills = yield* Bills.Bills;
    const company = yield* Effect.flatMap(Tenancy.currentCompany, Company.get);

    const credits = yield* documentsOf(creditNotes.find, company.id, terms);
    const dated = yield* documentsOf(invoices.find, company.id, terms);
    const credited = yield* Settlements.everyOf(
      Array.difference(
        Array.map(credits, ({ invoiceId }) => invoiceId),
        Array.map(dated, ({ id }) => id),
      ),
      (ids) => everyPage((page) => invoices.find({ in: { id: ids }, archived: "include" }, page)),
    );
    const charged = yield* Effect.forEach(
      yield* documentsOf(bills.find, company.id, terms),
      ({ id, kind, date, tax, base, approved, voided }) =>
        Effect.map(
          Effect.forEach(
            Option.toArray(voided),
            ({ at }) => Effect.map(dateAt(company, at), (on) => ({ at, on })),
            { concurrency: 1 },
          ),
          (taken) => ({ id, kind, date, tax, base, approved, voided: Array.head(taken) }),
        ),
      { concurrency: 1 },
    );

    return yield* Effect.fromResult(
      ActivityStatement.make(
        { invoices: [...dated, ...credited], creditNotes: credits, bills: charged },
        terms,
        labels,
      ),
    );
  });

/**
 * The GST figures of the current company for a period, as
 * `ActivityStatement.makeCash` works them out, on the cash basis. Payments
 * that nobody set against an invoice are in no figure: look at `unallocated`
 * before you lodge.
 *
 * The caller has to be allowed to do `receivable:list`, `allocation:list`,
 * `payable:list` and `payment-batch:list`, beside what {@link prepare} takes.
 * It reads every payment batch that was ever completed, and every allocation
 * that was undone.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as ActivityStatements from "@thomasfosterau/effect-biz/au/ActivityStatements";
 *
 * export const owed = ActivityStatements.prepareCash({
 *   from: CalendarDate.CalendarDate.make("2026-07-01"),
 *   to: CalendarDate.CalendarDate.make("2026-09-30"),
 * }).pipe(Effect.map(({ net, unallocated }) => ({ net, unallocated })));
 *
 * console.log(Effect.isEffect(owed)); // true
 * ```
 */
export const prepareCash: (
  terms: ActivityStatement.Terms,
  options?: Options,
) => Prepared<
  | Documented
  | Receivables.Receivables
  | Allocations.Allocations
  | Payables.Payables
  | PaymentBatches.PaymentBatches
> = Effect.fn("ActivityStatements.prepareCash")(function* (raw, { labels } = {}) {
  const terms = yield* validated(ActivityStatement.Terms, raw);
  const invoices = yield* Invoices.Invoices;
  const bills = yield* Bills.Bills;
  const { id: companyId } = yield* Effect.flatMap(Tenancy.currentCompany, Company.get);
  const window = { since: sinceOf(terms), to: terms.to };
  const sold = yield* Settlements.ofSales(companyId, window, yield* CreditNotes.CreditNotes);
  const bought = yield* Settlements.ofPurchases(companyId, window);

  return yield* Effect.fromResult(
    ActivityStatement.makeCash(
      {
        invoices: yield* Settlements.everyOf(sold.invoiceIds, (id) =>
          everyPage((page) =>
            invoices.find({ eq: { companyId }, in: { id }, archived: "include" }, page),
          ),
        ),
        creditNotes: sold.creditNotes,
        bills: Array.map(
          yield* Settlements.everyOf(bought.billIds, (id) =>
            everyPage((page) =>
              bills.find({ eq: { companyId }, in: { id }, archived: "include" }, page),
            ),
          ),
          // What was paid of one that was voided says all that it changes.
          ({ id, kind, date, tax, base, approved }) => ({
            id,
            kind,
            date,
            tax,
            base,
            approved,
            voided: Option.none(),
          }),
        ),
        settlements: [...sold.settlements, ...bought.settlements],
        unallocated: sold.unallocated,
      },
      terms,
      labels,
    ),
  );
});
