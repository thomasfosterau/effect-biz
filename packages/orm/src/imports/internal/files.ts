/** A job's file as it is kept: as it is, or encrypted where its importer reads secrets. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const Sealed = Schema.fromJsonString(Encryption.Encrypted);

const ownerOf = (id: ImportJob.ImportJobId) =>
  Effect.map(Tenancy.currentTenant, (tenantId) => ({ tenantId, kind: "ImportFile", id }));

const unreadable = () =>
  new BizError.BusinessRuleViolation({
    code: "imports.file-unreadable",
    reason: "The file of the import can't be decrypted: cancel it, and start another",
  });

/** What is kept of a file. */
export const seal = (
  { secrets }: Importer.Importer,
  id: ImportJob.ImportJobId,
  content: string,
): Effect.Effect<Uint8Array, BizError.Unavailable, Tenancy.TenantContext> =>
  Option.match(secrets, {
    onNone: () => Effect.succeed(content),
    onSome: ({ encryption }) =>
      Effect.flatMap(ownerOf(id), (owner) =>
        encryption.encrypt(Redacted.make(content), owner),
      ).pipe(Effect.flatMap((sealed) => Effect.orDie(Schema.encodeEffect(Sealed)(sealed)))),
  }).pipe(Effect.map((kept) => new TextEncoder().encode(kept)));

/** A file from what is kept of it. */
export const open = (
  { secrets }: Importer.Importer,
  id: ImportJob.ImportJobId,
  kept: Uint8Array,
): Effect.Effect<
  string,
  BizError.Unavailable | BizError.BusinessRuleViolation,
  Tenancy.TenantContext
> => {
  const text = new TextDecoder().decode(kept);
  return Option.match(secrets, {
    onNone: () => Effect.succeed(text),
    onSome: ({ encryption }) =>
      Effect.all([Schema.decodeEffect(Sealed)(text), ownerOf(id)], { concurrency: 1 }).pipe(
        Effect.flatMap(([sealed, owner]) => encryption.decrypt(sealed, owner)),
        Effect.catchTags({
          SchemaError: () => Effect.fail(unreadable()),
          Undecryptable: () => Effect.fail(unreadable()),
        }),
        Effect.map(Redacted.value),
      ),
  });
};
