/**
 * The number that a document carries, and the type of document that it is
 * numbered by. `./NumberSequence` issues numbers; a program that only reads
 * documents, such as a browser, needs none of that.
 *
 * @example
 * ```ts
 * import * as DocumentNumber from "@thomasfosterau/effect-biz/DocumentNumber";
 *
 * console.log(DocumentNumber.DocumentNumber.make("PO-0001")); // "PO-0001"
 * ```
 *
 * @module
 */

import * as Schema from "effect/Schema";

/**
 * A document type a company numbers: lower-case, dot-separated words, the
 * owning module first (`"sales.invoice"`, `"purchasing.order"`).
 */
export const DocumentType = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/),
).pipe(Schema.brand("DocumentType"));

/** A document type. */
export type DocumentType = typeof DocumentType.Type;

/** A number issued by a sequence: the text a document carries as its number. */
export const DocumentNumber = Schema.NonEmptyString.pipe(Schema.brand("DocumentNumber"));

/** An issued document number. */
export type DocumentNumber = typeof DocumentNumber.Type;
