/**
 * The service that gives what invoices and credit notes print, for a template
 * to lay out.
 *
 * It keeps nothing, so {@link layer} serves every provider of `./Invoices`
 * and `./CreditNotes`. Whoever may read one (`invoice:read`,
 * `credit-note:read`) may print it.
 *
 * See {@link InvoiceDocuments} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Address from "../Address.js";
import type * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import * as Printed from "../Document.js";
import type { CallContext } from "../internal/crud.js";
import { validated } from "../internal/service.js";
import type * as CreditNote from "./CreditNote.js";
import * as CreditNoteDocument from "./CreditNoteDocument.js";
import * as CreditNotes from "./CreditNotes.js";
import type * as Invoice from "./Invoice.js";
import * as InvoiceDocument from "./InvoiceDocument.js";
import * as Invoices from "./Invoices.js";

type PrintError =
  | BizError.Forbidden
  | BizError.NotFound
  | BizError.Unavailable
  | BizError.ValidationError;

/** The service's shape. */
export interface Service {
  /** What the invoice prints, in the company's locale unless another is given. */
  readonly invoice: (
    id: Invoice.InvoiceId,
    options?: Printed.WriteOptions,
  ) => Effect.Effect<InvoiceDocument.InvoiceDocument, PrintError, CallContext>;
  /** What the credit note prints, in the company's locale unless another is given. */
  readonly creditNote: (
    id: CreditNote.CreditNoteId,
    options?: Printed.WriteOptions,
  ) => Effect.Effect<CreditNoteDocument.CreditNoteDocument, PrintError, CallContext>;
}

/**
 * The {@link InvoiceDocuments} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
 * import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
 *
 * export const summarise = (id: Invoice.InvoiceId) =>
 *   InvoiceDocuments.InvoiceDocuments.use((documents) => documents.invoice(id)).pipe(
 *     Effect.map(({ totals, dueOn }) => `${totals.total.text} by ${dueOn.text}`),
 *   );
 *
 * console.log(typeof summarise); // "function"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class InvoiceDocuments extends Context.Service<InvoiceDocuments, Service>()(
  "@effect-biz/invoicing/InvoiceDocuments/InvoiceDocuments",
) {}

/** What the documents are made from. */
export type Dependencies =
  | Address.AddressFormats
  | Company.CompanyRepository
  | CreditNotes.CreditNotes
  | Invoices.Invoices
  | Printed.Branding
  | Printed.Labels;

/** The service, over whatever provides the invoices and the credit notes. */
export const layer: Layer.Layer<InvoiceDocuments, never, Dependencies> = Layer.effect(
  InvoiceDocuments,
  Effect.gen(function* () {
    const services =
      yield* Effect.context<Exclude<Dependencies, CreditNotes.CreditNotes | Invoices.Invoices>>();
    const invoices = yield* Invoices.Invoices;
    const creditNotes = yield* CreditNotes.CreditNotes;

    const writerOf = (
      { companyId }: Pick<Invoice.Invoice, "companyId">,
      options: Printed.WriteOptions,
    ) => Effect.provideContext(Printed.writer(companyId, options), services);

    return InvoiceDocuments.of({
      invoice: Effect.fn("InvoiceDocuments.invoice")(function* (id, raw = {}) {
        const options = yield* validated(Printed.WriteOptions, raw);
        const invoice = yield* invoices.get(id);

        return InvoiceDocument.of(invoice, yield* writerOf(invoice, options));
      }),
      creditNote: Effect.fn("InvoiceDocuments.creditNote")(function* (id, raw = {}) {
        const options = yield* validated(Printed.WriteOptions, raw);
        const note = yield* creditNotes.get(id);

        return CreditNoteDocument.of(note, yield* writerOf(note, options));
      }),
    });
  }),
);
