/**
 * Works out the current company's activity statement from the documents that
 * its invoicing and bills keep.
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
import * as ActivityStatement from "./ActivityStatement.js";
import type * as GstCodes from "./GstCodes.js";

/** What {@link prepare} may also be told. */
export interface Options {
  /** Where each tax code is reported: those of `./GstCodes` unless given. */
  readonly labels?: GstCodes.Labels;
}

/** Ids to ask for at once. */
const batch = 200;

/** How long a GST credit can be claimed for: ato.gov.au, "When you can claim a GST credit". */
const claimableMonths = 48;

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
  { from, to, previousLodgedAt }: ActivityStatement.Terms,
): Effect.Effect<ReadonlyArray<A>, E, R> => {
  const since =
    previousLodgedAt === undefined ? from : CalendarDate.addMonths(from, -claimableMonths);
  const wanted: ReadonlyArray<Wanted> = [
    { eq: { companyId }, range: { date: { gte: since, lte: to } }, archived: "include" },
    { eq: { companyId, status: "voided" }, range: { date: { lt: since } }, archived: "include" },
  ];
  return Effect.map(
    Effect.forEach(wanted, (query) => everyPage((page) => find(query, page)), { concurrency: 1 }),
    Array.flatten,
  );
};

/**
 * The GST figures of the current company for a period, as
 * `ActivityStatement.make` works them out. Nothing is kept or lodged: keep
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
export const prepare: (
  terms: ActivityStatement.Terms,
  options?: Options,
) => Effect.Effect<
  ActivityStatement.ActivityStatement,
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation,
  | Invoices.Invoices
  | CreditNotes.CreditNotes
  | Bills.Bills
  | Company.CompanyRepository
  | CrudInternal.CallContext
  | Tenancy.CompanyContext
> = Effect.fn("ActivityStatements.prepare")(function* (raw, { labels } = {}) {
  const terms = yield* validated(ActivityStatement.Terms, raw);
  const invoices = yield* Invoices.Invoices;
  const creditNotes = yield* CreditNotes.CreditNotes;
  const bills = yield* Bills.Bills;
  const company = yield* Effect.flatMap(Tenancy.currentCompany, Company.get);

  const credits = yield* documentsOf(creditNotes.find, company.id, terms);
  const dated = yield* documentsOf(invoices.find, company.id, terms);
  const credited = yield* Effect.forEach(
    Array.chunksOf(
      Array.difference(
        Array.dedupe(Array.map(credits, ({ invoiceId }) => invoiceId)),
        Array.map(dated, ({ id }) => id),
      ),
      batch,
    ),
    (ids) => everyPage((page) => invoices.find({ in: { id: ids }, archived: "include" }, page)),
    { concurrency: 1 },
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
      { invoices: [...dated, ...Array.flatten(credited)], creditNotes: credits, bills: charged },
      terms,
      labels,
    ),
  );
});
