/**
 * Files sent with a ticket's messages: what a sender gives, what a reader is
 * shown, and what the host lets each kind of sender give.
 *
 * A file is sent with its message and is seen by whoever sees the message.
 * Core's `./Attachments` stores it, on the message.
 *
 * See {@link Rules} for an example.
 *
 * @module
 */

import * as Attachments from "../Attachments.js";
import * as BizError from "../BizError.js";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A file to send with a message. As JSON, its bytes are base64. */
export const Upload = Schema.Struct({
  /** Its name. */
  name: Attachments.FileName,
  /** Its media type, which the sender's {@link Rule} must allow. */
  contentType: Attachments.ContentType,
  /** Its bytes. */
  content: Schema.Uint8ArrayFromBase64,
});

/** A file to send with a message. */
export type Upload = typeof Upload.Type;

/** A file on a message, without its bytes. */
export class TicketAttachment extends Schema.Class<
  TicketAttachment,
  { readonly brand: unique symbol }
>("@effect-biz/service/TicketAttachment/TicketAttachment")({
  /** The attachment's id. Knowing it gives no access to the file. */
  id: Attachments.AttachmentId,
  /** The file's name, as its sender gave it. */
  name: Attachments.FileName,
  /** Its media type, as its sender gave it. */
  contentType: Attachments.ContentType,
  /** Its size in bytes. */
  size: Attachments.File.fields.size,
}) {}

/** A file and its bytes. As JSON, they are base64. */
export class Download extends Schema.Class<Download, { readonly brand: unique symbol }>(
  "@effect-biz/service/TicketAttachment/Download",
)({
  /** What is known of the file. */
  attachment: TicketAttachment,
  /** Its bytes. */
  content: Schema.Uint8ArrayFromBase64,
}) {}

/** What one message may bring. */
export interface Rule {
  /** The most files; 0 for none at all. */
  readonly maxFiles: number;
  /** The most bytes, all its files together. */
  readonly maxBytes: number;
  /** The media types taken, in lower case and without parameters: `"image/png"`. */
  readonly contentTypes: ReadonlyArray<string>;
}

const megabytes = (count: number): number => count * 1024 * 1024;

/** Pictures a browser shows, and PDF: what a screenshot or a receipt comes as. */
const picturesAndPdf = ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"];

const documents = [
  ...picturesAndPdf,
  "image/heic",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

/**
 * What the host lets each kind of sender give: a guest three files of 5 MiB
 * together, a customer five of 10 MiB and staff ten of 20 MiB, unless it
 * provides other rules. A guest sends pictures and PDFs; the others text,
 * CSV, Word and Excel files too.
 *
 * The media type is the sender's claim: a rule keeps honest senders to what
 * the host expects, and is no scan for malware.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as TicketAttachment from "@thomasfosterau/effect-biz/service/TicketAttachment";
 *
 * // Guests send no files. Give this to the layer of whoever provides the tickets.
 * const noGuestFiles = Layer.effect(
 *   TicketAttachment.Rules,
 *   Effect.map(TicketAttachment.Rules, (rules) => ({
 *     ...rules,
 *     guest: { ...rules.guest, maxFiles: 0 },
 *   })),
 * );
 * const guests = Effect.map(TicketAttachment.Rules, ({ guest }) => guest.maxFiles);
 * console.log(Effect.runSync(guests), Effect.runSync(guests.pipe(Effect.provide(noGuestFiles)))); // 3 0
 * ```
 */
export const Rules: Context.Reference<Record<"guest" | "customer" | "staff", Rule>> =
  Context.Reference<Record<"guest" | "customer" | "staff", Rule>>(
    "@effect-biz/service/TicketAttachment/Rules",
    {
      defaultValue: () => ({
        guest: { maxFiles: 3, maxBytes: megabytes(5), contentTypes: picturesAndPdf },
        customer: { maxFiles: 5, maxBytes: megabytes(10), contentTypes: documents },
        staff: { maxFiles: 10, maxBytes: megabytes(20), contentTypes: documents },
      }),
    },
  );

/** A media type without its parameters, in lower case. */
const essenceOf = (contentType: string): string =>
  contentType.replace(/;.*$/, "").trim().toLowerCase();

/**
 * Refuses files a rule does not allow, naming every reason at once. The
 * commands check for themselves: this is for a host that receives an email
 * and leaves out what would make its message be refused.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as TicketAttachment from "@thomasfosterau/effect-biz/service/TicketAttachment";
 *
 * const page = { name: "a.html", contentType: "text/html", content: new Uint8Array() };
 * const program = Effect.gen(function* () {
 *   const { customer } = yield* TicketAttachment.Rules;
 *   const { issues } = yield* Effect.flip(TicketAttachment.check(customer, [page]));
 *   return issues.map(({ path }) => path.join("."));
 * });
 * console.log(Effect.runSync(program)); // ["attachments.0.contentType"]
 * ```
 */
export const check = (
  { maxFiles, maxBytes, contentTypes }: Rule,
  uploads: ReadonlyArray<Upload> = [],
): Effect.Effect<void, BizError.ValidationError> => {
  const bytes = Array.reduce(uploads, 0, (total, { content }) => total + content.byteLength);
  const issues = [
    ...(uploads.length > maxFiles
      ? [
          new BizError.Issue({
            path: ["attachments"],
            message: `Expected at most ${maxFiles} files, got ${uploads.length}`,
          }),
        ]
      : []),
    ...(bytes > maxBytes
      ? [
          new BizError.Issue({
            path: ["attachments"],
            message: `Expected at most ${maxBytes} bytes in all, got ${bytes}`,
          }),
        ]
      : []),
    ...Array.getSomes(
      Array.map(uploads, ({ contentType }, index) =>
        contentTypes.includes(essenceOf(contentType))
          ? Option.none()
          : Option.some(
              new BizError.Issue({
                path: ["attachments", index, "contentType"],
                message: "Files of this type are not taken",
              }),
            ),
      ),
    ),
  ];
  return Array.isReadonlyArrayNonEmpty(issues)
    ? Effect.fail(new BizError.ValidationError({ issues }))
    : Effect.void;
};
