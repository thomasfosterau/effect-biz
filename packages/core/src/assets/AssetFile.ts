/**
 * Files kept with an asset: photographs, manuals, receipts and certificates.
 * Core's `./Attachments` stores them, on the asset.
 *
 * @module
 */

import * as Attachments from "../Attachments.js";
import * as Audit from "../Audit.js";
import * as Schema from "effect/Schema";
import * as Asset from "./Asset.js";

/** A file to keep with an asset. As JSON, its bytes are base64. */
export const Upload = Schema.Struct({
  /** Its name. */
  name: Attachments.FileName,
  /** Its media type, which nothing checks. */
  contentType: Attachments.ContentType,
  /** Its bytes. */
  content: Schema.Uint8ArrayFromBase64,
});

/** A file to keep with an asset. */
export type Upload = typeof Upload.Type;

/** A file kept with an asset, without its bytes. */
export class AssetFile extends Schema.Class<AssetFile, { readonly brand: unique symbol }>(
  "@effect-biz/assets/AssetFile/AssetFile",
)({
  /** The attachment's id. Knowing it gives no access to the file. */
  id: Attachments.AttachmentId,
  /** The asset. */
  assetId: Asset.AssetId,
  /** The file's name, as uploaded. */
  name: Attachments.FileName,
  /** Its media type, as uploaded. */
  contentType: Attachments.ContentType,
  /** Its size in bytes. */
  size: Attachments.File.fields.size,
  /** Who added it, and when. */
  audit: Audit.AuditFields,
}) {}

/** A file and its bytes. As JSON, they are base64. */
export class Download extends Schema.Class<Download, { readonly brand: unique symbol }>(
  "@effect-biz/assets/AssetFile/Download",
)({
  /** What is known of the file. */
  file: AssetFile,
  /** Its bytes. */
  content: Schema.Uint8ArrayFromBase64,
}) {}
