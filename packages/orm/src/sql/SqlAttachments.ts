/**
 * Core's `Attachments.AttachmentRepository` over SQL, in the `attachments`
 * table. The files' bytes are in the host's `BlobStore`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as Records from "./internal/records.js";
import type * as Migrator from "./Migrator.js";
import * as SqlRepository from "./SqlRepository.js";
import type * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

const TABLE = "attachments";

/** How the attachments are stored in the table called `table`. */
const optionsFor = (table: string) =>
  ({
    table,
    entity: Attachments.entity,
    fields: (columns: Column.Columns) => ({
      ...Records.fields(columns),
      file: columns.nullable(columns.json(Attachments.File)),
    }),
    filterable: Records.filterable,
  }) as const;

/** Creates the table of attachments: one of `Foundation.module`'s migrations. */
export const migration: Migrator.Migration = {
  id: "0006_create_attachments",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { jsonType } = yield* Dialect.current;
    return yield* Records.createTable(
      yield* Tables.name(TABLE),
      sql`file ${sql.literal(jsonType)}`,
    );
  }),
};

/**
 * The `Attachments.AttachmentRepository` over the `attachments` table that
 * `Foundation.module`'s migrations create.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 * import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlAttachments from "@thomasfosterau/effect-biz-orm/sql/SqlAttachments";
 * import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const order = { entityKind: "Order", entityId: "SO-1" };
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module]);
 *   const attachments = yield* Attachments.Attachments;
 *   const { id } = yield* attachments.add({
 *     entity: order,
 *     name: "receipt.txt",
 *     contentType: "text/plain",
 *     content: new TextEncoder().encode("paid"),
 *   });
 *   return new TextDecoder().decode(yield* attachments.content(id));
 * });
 *
 * const layer = Attachments.layer().pipe(
 *   Layer.provide([
 *     BlobStore.layerMemory, // your own over S3, R2 or a file system
 *     SqlAttachments.layer,
 *     EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
 *   ]),
 *   Layer.provide(Id.layer),
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // "paid"
 * ```
 */
export const layer: Layer.Layer<
  Attachments.AttachmentRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(
  Attachments.AttachmentRepository,
  Effect.map(
    Effect.flatMap(Tables.name(TABLE), (table) => SqlRepository.make(optionsFor(table))),
    Attachments.AttachmentRepository.of,
  ),
);
