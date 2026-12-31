/**
 * Files attached to any record of the host's: what is known of each in the
 * repository, its bytes in the host's `BlobStore`.
 *
 * `add` stores the bytes first and then commits the {@link Attachment} with
 * its event, so an attachment that can be listed has its content. `content`
 * reads the bytes back and checks them against the SHA-256 taken when they
 * were added: damaged or replaced bytes are refused
 * (`attachments.checksum-mismatch`), never returned.
 *
 * {@link Attachments} neither checks that the record exists nor asks a
 * policy: the module or host that owns the record does both before it calls.
 * Nor does it look inside a file: scan for malware, and limit the media types
 * you take, before `add`. A file's name and media type are the uploader's
 * claims, so serve one with {@link downloadHeaders}, or an HTML file runs as
 * your page.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Actor from "./Actor.js";
import * as Audit from "./Audit.js";
import * as AuditTrail from "./AuditTrail.js";
import * as BizError from "./BizError.js";
import * as BlobStore from "./BlobStore.js";
import * as DomainEvent from "./DomainEvent.js";
import * as Entity from "./Entity.js";
import * as EntityRef from "./EntityRef.js";
import * as EventRecorder from "./EventRecorder.js";
import * as Id from "./Id.js";
import * as Memory from "./Memory.js";
import * as Page from "./Page.js";
import * as PersonalData from "./PersonalData.js";
import type * as Repository from "./Repository.js";
import * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** The entity kind of an attachment, in events and errors. */
export const ENTITY = "Attachment";

/** An attachment's id. */
export const AttachmentId = Id.make("AttachmentId");

/** An attachment's id. */
export type AttachmentId = typeof AttachmentId.Type;

/**
 * A file's name, to show and to download it by: at most 255 characters, with
 * no slash, backslash or control character. Never a path to store it under.
 */
export const FileName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(255),
  Schema.isPattern(/^[^\p{Cc}/\\]*$/u, {
    expected: "a file name with no slash, backslash or control character",
  }),
).pipe(PersonalData.annotate("contact"));

/** A file's name. */
export type FileName = typeof FileName.Type;

/** A media type, such as `"image/png"` or `"text/plain; charset=utf-8"`. */
export const ContentType = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.isPattern(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+(?:;[\x20-\x7e]*)?$/, {
    expected: "a media type such as image/png",
  }),
);

/** A media type. */
export type ContentType = typeof ContentType.Type;

/** Characters `encodeURIComponent` leaves that RFC 8187 has no place for. */
const encodeExtended = (text: string): string =>
  encodeURIComponent(text).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * The headers to serve an attached file with, so that a browser saves it
 * under its name and never shows it as a page of yours, and no shared cache
 * keeps it. Send its bytes as `application/octet-stream`: the media type
 * stored is only what the uploader said.
 *
 * @example
 * ```ts
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 *
 * console.log(Attachments.downloadHeaders("Reçu.pdf")["content-disposition"]);
 * // attachment; filename="Re_u.pdf"; filename*=UTF-8''Re%C3%A7u.pdf
 * ```
 */
export const downloadHeaders = (name: FileName) => {
  // A lone surrogate is a valid file name, and has no encoding.
  const wellFormed = name.toWellFormed();
  const plain = wellFormed.replace(/[^\x20-\x7e]|["%\\]/gu, "_");
  return {
    "content-disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeExtended(wellFormed)}`,
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  } as const;
};

/** What is known of an attached file. */
export class File extends Schema.Class<File, { readonly brand: unique symbol }>(
  "@effect-biz/Attachments/File",
)({
  /** Its name, as uploaded. */
  name: FileName,
  /** Its media type, as uploaded. */
  contentType: ContentType,
  /** Its size in bytes. */
  size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The SHA-256 of its bytes, in lower-case hex. */
  checksum: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
}) {}

/** A file attached to a record. It never changes, except to be erased. */
export class Attachment extends Schema.Class<Attachment, { readonly brand: unique symbol }>(
  "@effect-biz/Attachments/Attachment",
)({
  /** The attachment's id. Ids sort by when the files were added. */
  id: AttachmentId,
  /** The record it is on: its kind and its id. */
  ...EntityRef.fields,
  /** The file; `None` once erased. */
  file: Schema.OptionFromNullOr(File),
  /** Whether it was erased. */
  erased: Schema.Boolean,
  /** Who added it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What {@link Attachments} `add` takes. */
export const AddInput = Schema.Struct({
  /** The record to attach it to. */
  entity: EntityRef.EntityRef,
  /** The file's name. */
  name: FileName,
  /** Its media type. */
  contentType: ContentType,
  /** Its bytes, whole in memory: `Options.maxBytes` bounds them. */
  content: Schema.Uint8Array,
});

/** What {@link Attachments} `add` takes. */
export type AddInput = typeof AddInput.Type;

const Named = Schema.Struct({ attachmentId: AttachmentId, ...EntityRef.fields });

/** A file was attached. */
export const Added = DomainEvent.make("attachments.attachment.added", Named);

/** A file was removed for good, with its name. */
export const Erased = DomainEvent.make("attachments.attachment.erased", Named);

const touches = ({ entityKind, entityId }: EntityRef.EntityRef) => [{ entityKind, entityId }];

/** The events of attachments for `AuditTrail.subscriber`, each also in the trail of the attachment's record. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = [
  AuditTrail.tracked(Added, { touches }),
  AuditTrail.tracked(Erased, { touches }),
];

/** An attachment as an effect-domain type and aggregate, for the layers that store it. */
export const entity: Entity.Entity<
  Attachment,
  AttachmentId,
  Entity.TypeOf<typeof ENTITY, typeof Attachment.fields>,
  DomainEvent.MessageOf<typeof Erased>
> = Entity.make(ENTITY, Attachment, { events: [Erased] });

/** The persistence port of attachments. */
export class AttachmentRepository extends Context.Service<
  AttachmentRepository,
  Repository.Port<Attachment, AttachmentId> &
    Entity.Repository<
      Attachment,
      AttachmentId,
      (typeof entity)["type"],
      DomainEvent.MessageOf<typeof Erased>
    >
>()("@effect-biz/Attachments/AttachmentRepository") {}

/** An in-memory {@link AttachmentRepository}, for tests and embedded hosts. */
export const layerRepositoryMemory: Layer.Layer<AttachmentRepository> = Layer.effect(
  AttachmentRepository,
  Effect.map(Memory.makeStore<AttachmentId, Attachment>(), (store) =>
    AttachmentRepository.of(Memory.repository(store, entity)),
  ),
);

class Erase extends Schema.TaggedClass<Erase, { readonly brand: unique symbol }>()(
  "EraseAttachment",
  {},
) {}

const aggregate = entity.aggregate.handles(Erase, (attachment, _, { id }) => {
  const { erased, entityKind, entityId } = attachment.fields;
  return Effect.succeed(
    erased
      ? Decision.unchanged
      : Decision.accept(Type.patch(attachment, { file: Option.none(), erased: true }), [
          Erased.happened({ attachmentId: id, entityKind, entityId }),
        ]),
  );
});

/** The files attached to the current tenant's records. */
export class Attachments extends Context.Service<
  Attachments,
  {
    /**
     * Attaches a file to a record, as the current actor. One larger than
     * `Options.maxBytes` is a `ValidationError` at `content`.
     *
     * Inside a transaction of yours, the bytes are stored even if yours then
     * fails: they stay in the blob store with no attachment.
     */
    readonly add: (
      input: AddInput,
    ) => Effect.Effect<
      Attachment,
      BizError.ValidationError | BizError.ConcurrencyConflict | BizError.Unavailable,
      Tenancy.TenantContext | Actor.CurrentActor
    >;
    /** The attachment with this id, erased or not. */
    readonly get: (
      id: AttachmentId,
    ) => Effect.Effect<Attachment, BizError.NotFound | BizError.Unavailable, Tenancy.TenantContext>;
    /**
     * An attachment's bytes, checked. Erased, or gone from the blob store,
     * it is `NotFound`; with other bytes than were added, a
     * `BusinessRuleViolation` (`attachments.checksum-mismatch`).
     */
    readonly content: (
      id: AttachmentId,
    ) => Effect.Effect<
      Uint8Array,
      BizError.NotFound | BizError.BusinessRuleViolation | BizError.Unavailable,
      Tenancy.TenantContext
    >;
    /** One page of the files on a record, in the order added, without the erased ones. */
    readonly list: (
      entity: EntityRef.EntityRef,
      request?: Page.Request,
    ) => Effect.Effect<
      Page.Page<Attachment>,
      BizError.ValidationError | BizError.Unavailable,
      Tenancy.TenantContext
    >;
    /**
     * Every file on any of these records of one kind, in the order added,
     * without the erased ones: for a page of records with their files, in
     * place of a list for each.
     */
    readonly listMany: (
      entityKind: string,
      entityIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<Attachment>, BizError.Unavailable, Tenancy.TenantContext>;
    /**
     * Deletes a file's bytes, then its name and the rest of what is known of
     * it, for good. If it fails part-way, call it again; once erased, it does
     * nothing.
     */
    readonly erase: (
      id: AttachmentId,
    ) => Effect.Effect<
      Attachment,
      BizError.NotFound | BizError.ConcurrencyConflict | BizError.Unavailable,
      Tenancy.TenantContext | Actor.CurrentActor
    >;
  }
>()("@effect-biz/Attachments/Attachments") {}

/** How {@link layer} is set up. */
export interface Options {
  /** The largest file taken, in bytes; {@link defaultMaxBytes} by default. */
  readonly maxBytes?: number;
}

/** The largest file taken when {@link Options} gives none: 25 MiB. */
export const defaultMaxBytes: number = 25 * 1024 * 1024;

/** The key an attachment's bytes are stored under. */
const keyOf = (id: AttachmentId): Effect.Effect<string, never, Tenancy.TenantContext> =>
  Effect.map(Tenancy.currentTenant, (tenantId) => `${tenantId}/${id}`);

const isUnavailable = Schema.is(BizError.Unavailable);

/** Whether a commit that ended so may still have been applied. */
const mayHaveCommitted = <E>(exit: Exit.Exit<unknown, E>): boolean =>
  Exit.isSuccess(exit) || Option.exists(Exit.findErrorOption(exit), isUnavailable);

const make = Effect.fnUntraced(function* ({ maxBytes = defaultMaxBytes }: Options) {
  const attachments = yield* AttachmentRepository;
  const blobs = yield* BlobStore.BlobStore;
  const digest = yield* Digest.Digest;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const recorder = yield* EventRecorder.EventRecorder;
  const ids = yield* Id.IdGenerator;

  const checksumOf = (content: Uint8Array) => digest.digestHex(Digest.sha256, content);

  const commit = (attachment: Attachment) => {
    const { id, entityKind, entityId, audit } = attachment;
    return UnitOfWork.within(
      unitOfWork,
      Effect.andThen(
        attachments.insert(attachment),
        recorder.record(
          Added.of({
            aggregate: { kind: ENTITY, id, version: audit.version },
            payload: { attachmentId: id, entityKind, entityId },
          }),
        ),
      ),
    ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
  };

  /** Every file on these records, from a page on. */
  const filesOn = (
    entityKind: string,
    entityIds: ReadonlyArray<string>,
    request: Page.Request,
  ): Effect.Effect<ReadonlyArray<Attachment>, BizError.Unavailable, Tenancy.TenantContext> =>
    attachments
      .find({ eq: { entityKind, erased: false }, in: { entityId: entityIds } }, request)
      .pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.flatMap(({ items, nextCursor }) =>
          Option.match(nextCursor, {
            onNone: () => Effect.succeed(items),
            onSome: (cursor) =>
              Effect.map(
                filesOn(entityKind, entityIds, { ...request, cursor }),
                Array.prependAll(items),
              ),
          }),
        ),
      );

  return Attachments.of({
    add: Effect.fn("Attachments.add")(function* (raw) {
      const input = yield* BizError.decodeUnknown(Schema.toType(AddInput))(raw);
      const { entity: on, name, contentType } = input;
      const size = input.content.byteLength;
      if (size > maxBytes) {
        return yield* BizError.invalid(
          ["content"],
          `Expected at most ${maxBytes} bytes, got ${size}`,
        );
      }
      // Its own copy: the caller may reuse its buffer while the bytes are hashed and stored.
      const content = input.content.slice();
      const checksum = yield* checksumOf(content);
      const id = yield* Effect.provideService(Id.generate(AttachmentId), Id.IdGenerator, ids);
      const key = yield* keyOf(id);
      const attachment = new Attachment({
        id,
        ...on,
        file: Option.some(new File({ name, contentType, size, checksum })),
        erased: false,
        audit: yield* Audit.created,
      });
      const discard = Effect.ignore(blobs.delete(key));
      // Uninterruptible from the end of `put` to the end of the commit, so that neither is left alone.
      yield* Effect.uninterruptibleMask((restore) =>
        restore(blobs.put(key, { content, contentType, size, checksum })).pipe(
          Effect.onError(() => discard),
          Effect.andThen(
            Effect.onExit(commit(attachment), (exit) =>
              mayHaveCommitted(exit) ? Effect.void : discard,
            ),
          ),
        ),
      );

      return attachment;
    }),
    get: Effect.fn("Attachments.get")((id) => attachments.get(id)),
    content: Effect.fn("Attachments.content")(function* (id) {
      const missing = () => new BizError.NotFound({ entity: ENTITY, id });
      const { file } = yield* attachments.get(id);
      const { checksum } = yield* Effect.fromOption(file, missing);
      const content = yield* Effect.flatMap(
        Effect.flatMap(keyOf(id), blobs.get),
        Effect.fromOption(missing),
      );
      if ((yield* checksumOf(content)) !== checksum) {
        return yield* new BizError.BusinessRuleViolation({
          code: "attachments.checksum-mismatch",
          reason: "The stored content is not what was attached",
          details: Option.some({ attachmentId: id }),
        });
      }

      return content;
    }),
    list: Effect.fn("Attachments.list")(({ entityKind, entityId }, request) =>
      attachments.find({ eq: { entityKind, entityId, erased: false } }, request),
    ),
    listMany: Effect.fn("Attachments.listMany")((entityKind, entityIds) =>
      Array.isReadonlyArrayNonEmpty(entityIds)
        ? filesOn(entityKind, entityIds, { limit: Page.maxLimit })
        : Effect.succeed([]),
    ),
    erase: Effect.fn("Attachments.erase")(function* (id) {
      const stored = yield* attachments.get(id);
      if (stored.erased) {
        return stored;
      }
      yield* Effect.flatMap(keyOf(id), blobs.delete);
      return yield* UnitOfWork.within(
        unitOfWork,
        attachments.execute(aggregate, id, new Erase()),
      ).pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTags({ AlreadyExists: Effect.die, InvalidTransition: Effect.die }),
      );
    }),
  });
});

/**
 * The {@link Attachments} service over an {@link AttachmentRepository} and
 * the host's `BlobStore`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 * import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const ticket = { entityKind: "Ticket", entityId: "0190a6e4-1c2d-7abc-8def-0000000000d1" };
 *
 * const program = Effect.gen(function* () {
 *   const attachments = yield* Attachments.Attachments;
 *   const { id } = yield* attachments.add({
 *     entity: ticket,
 *     name: "log.txt",
 *     contentType: "text/plain",
 *     content: new TextEncoder().encode("it broke"),
 *   });
 *   const content = yield* attachments.content(id);
 *   yield* attachments.erase(id);
 *   const { items } = yield* attachments.list(ticket);
 *   return [new TextDecoder().decode(content), items.length];
 * });
 *
 * const layer = Attachments.layer({ maxBytes: 1_000_000 }).pipe(
 *   Layer.provide([
 *     Attachments.layerRepositoryMemory,
 *     BlobStore.layerMemory, // your own over S3, R2 or a file system
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *   ]),
 *   Layer.provide(Id.layerSequential),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("portal")),
 *   ),
 * ).then(console.log); // ["it broke", 0]
 * ```
 */
export const layer = (
  options: Options = {},
): Layer.Layer<
  Attachments,
  never,
  | AttachmentRepository
  | BlobStore.BlobStore
  | UnitOfWork.UnitOfWork
  | EventRecorder.EventRecorder
  | Id.IdGenerator
> => Layer.effect(Attachments, make(options)).pipe(Layer.provide(Digest.layerWebCrypto));
