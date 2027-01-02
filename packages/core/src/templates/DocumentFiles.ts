/**
 * The service that makes files of printed documents, and keeps them on the
 * record that was printed.
 *
 * See {@link DocumentFiles} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Actor from "../Actor.js";
import * as Attachments from "../Attachments.js";
import type * as BizError from "../BizError.js";
import type * as Document from "../Document.js";
import * as EventRecorder from "../EventRecorder.js";
import type * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as DocumentEvent from "./DocumentEvent.js";
import * as DocumentTemplates from "./DocumentTemplates.js";
import * as PdfRenderer from "./PdfRenderer.js";

/** What every printed document has that its file is made from. */
export type AnyDocument = Pick<
  Document.Head<string, never>,
  "type" | "companyId" | "source" | "locale" | "title" | "number"
>;

/** What a file can be: a PDF, or the page that one is made from. */
export type Format = "pdf" | "html";

/** A document as a file. */
export type File = Pick<Attachments.AddInput, "name" | "contentType" | "content">;

const contentTypes: Readonly<Record<Format, Attachments.ContentType>> = {
  pdf: "application/pdf",
  html: "text/html; charset=utf-8",
};

/** What a file of it is called: `"Invoice INV-0001.pdf"`. */
const nameOf = ({ title, number, type }: AnyDocument, format: Format): Attachments.FileName => {
  const written = Array.join([title, ...Option.toArray(number)], " ")
    .replace(/[\p{Cc}/\\]+/gu, "-")
    .slice(0, 200)
    .trim();
  return Attachments.FileName.make(`${written === "" ? type : written}.${format}`);
};

/** Why no file is made of a document. */
export type MakeError = BizError.BusinessRuleViolation | BizError.Unavailable;

/**
 * The service that makes files of documents. It authorises nothing: whoever
 * read the document did, and must ask before they keep a file on its record.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
 * import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
 * import * as DocumentFiles from "@thomasfosterau/effect-biz/templates/DocumentFiles";
 *
 * export const keepInvoice = Effect.fnUntraced(function* (id: Invoice.InvoiceId) {
 *   const documents = yield* InvoiceDocuments.InvoiceDocuments;
 *   const files = yield* DocumentFiles.DocumentFiles;
 *   return yield* files.keep(yield* documents.invoice(id), "pdf");
 * });
 *
 * console.log(typeof keepInvoice); // "function"
 * ```
 */
export class DocumentFiles extends Context.Service<
  DocumentFiles,
  {
    /** A file of the document, which is not kept. */
    readonly make: (
      document: AnyDocument,
      format: Format,
    ) => Effect.Effect<File, MakeError, Tenancy.TenantContext>;
    /**
     * Makes a file of the document, attaches it to the record that was
     * printed, and records `DocumentEvent.Rendered`. Each call keeps another.
     */
    readonly keep: (
      document: AnyDocument,
      format: Format,
    ) => Effect.Effect<
      Attachments.Attachment,
      MakeError | BizError.ValidationError | BizError.ConcurrencyConflict,
      Tenancy.TenantContext | Actor.CurrentActor
    >;
  }
>()("@effect-biz/templates/DocumentFiles/DocumentFiles") {}

const makeService = Effect.fnUntraced(function* () {
  const templates = yield* DocumentTemplates.DocumentTemplates;
  const pdfs = yield* PdfRenderer.PdfRenderer;
  const attachments = yield* Attachments.Attachments;
  const recorder = yield* EventRecorder.EventRecorder;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;

  const make = Effect.fn("DocumentFiles.make")(function* (document: AnyDocument, format: Format) {
    const page = yield* templates.render(document);
    const content =
      format === "pdf" ? yield* pdfs.render(page) : new globalThis.TextEncoder().encode(page);

    return { name: nameOf(document, format), contentType: contentTypes[format], content };
  });

  return DocumentFiles.of({
    make,
    keep: Effect.fn("DocumentFiles.keep")(function* (document, format) {
      const { companyId, type, locale, source } = document;
      const { entityKind, entityId } = source;
      // Made before the transaction, as a browser can take its time.
      const file = yield* make(document, format);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.tap(
          attachments.add({ entity: { entityKind, entityId }, ...file }),
          ({ id, audit }) =>
            recorder.record(
              DocumentEvent.Rendered.of({
                aggregate: { kind: Attachments.ENTITY, id, version: audit.version },
                payload: {
                  attachmentId: id,
                  contentType: file.contentType,
                  companyId,
                  documentType: type,
                  locale,
                  source,
                },
              }),
            ),
        ),
      );
    }),
  });
});

/** The service, over the host's templates, PDF renderer and attachments. */
export const layer: Layer.Layer<
  DocumentFiles,
  never,
  | DocumentTemplates.DocumentTemplates
  | PdfRenderer.PdfRenderer
  | Attachments.Attachments
  | EventRecorder.EventRecorder
  | UnitOfWork.UnitOfWork
> = Layer.effect(DocumentFiles, makeService());
