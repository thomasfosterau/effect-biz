/**
 * What happens to printed documents.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Attachments from "../Attachments.js";
import * as AuditTrail from "../AuditTrail.js";
import * as Document from "../Document.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";

/**
 * A document was printed and its file kept, so that a subscriber can email or
 * print it. It says nothing of who the document is for.
 */
export const Rendered = DomainEvent.make(
  "documents.document.rendered",
  Schema.Struct({
    /** The file. */
    attachmentId: Attachments.AttachmentId,
    /** Its media type. */
    contentType: Attachments.ContentType,
    /** The company that the document is from. */
    companyId: Tenancy.CompanyId,
    /** The type of document, such as `"invoice"`. */
    documentType: Schema.NonEmptyString,
    /** The locale it is written in. */
    locale: Schema.NonEmptyString,
    /** What was printed, and the version of it. */
    source: Document.Source,
  }),
);

/** The events of printed documents for `AuditTrail.subscriber`, each also in the trail of what was printed. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = [
  AuditTrail.tracked(Rendered, {
    touches: ({ source: { entityKind, entityId } }) => [{ entityKind, entityId }],
  }),
];
