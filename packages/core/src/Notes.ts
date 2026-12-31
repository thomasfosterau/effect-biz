/**
 * Notes that people write on any record of the host's: plain text or
 * Markdown, with who wrote each and when.
 *
 * A {@link Note} names its record by an `EntityRef.EntityRef`, and its
 * `audit` fields say who wrote and last edited it. Each command commits its
 * change and its event in one unit of work; the events name the note and its
 * record, never what the note says. {@link Notes} neither checks that the
 * record exists nor asks a policy: the module or host that owns the record
 * does both before it calls, as it does for its own fields.
 *
 * A note is never deleted. {@link Notes} `erase` removes its text for good
 * and leaves its id, author and times, so the audit trail still makes sense.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Actor from "./Actor.js";
import * as Audit from "./Audit.js";
import * as AuditTrail from "./AuditTrail.js";
import * as BizError from "./BizError.js";
import * as DomainEvent from "./DomainEvent.js";
import * as Entity from "./Entity.js";
import * as EntityRef from "./EntityRef.js";
import * as EventRecorder from "./EventRecorder.js";
import * as Id from "./Id.js";
import * as Memory from "./Memory.js";
import type * as Page from "./Page.js";
import * as PersonalData from "./PersonalData.js";
import type * as Repository from "./Repository.js";
import type * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** The entity kind of a note, in events and errors. */
export const ENTITY = "Note";

/** A note's id. */
export const NoteId = Id.make("NoteId");

/** A note's id. */
export type NoteId = typeof NoteId.Type;

/** How a note's body is written. Markdown is kept as typed: whoever renders it makes it safe. */
export const Format = Schema.Literals(["text", "markdown"]);

/** How a note's body is written. */
export type Format = typeof Format.Type;

/** What a note says: not blank, with no space around it. Personal data, since anyone may be written about. */
export const Body = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  PersonalData.annotate("contact"),
);

/** What a note says. */
export type Body = typeof Body.Type;

/** A note on a record. */
export class Note extends Schema.Class<Note, { readonly brand: unique symbol }>(
  "@effect-biz/Notes/Note",
)({
  /** The note's id. Ids sort by when the notes were written. */
  id: NoteId,
  /** The record it is on: its kind and its id. */
  ...EntityRef.fields,
  /** How its body is written. */
  format: Format,
  /** What it says; `None` once erased. */
  body: Schema.OptionFromNullOr(Body),
  /** Whether it was erased. */
  erased: Schema.Boolean,
  /** Who wrote it and last edited it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What {@link Notes} `add` takes. */
export const AddInput = Schema.Struct({
  /** The record to write on. */
  entity: EntityRef.EntityRef,
  /** What to write. */
  body: Body,
  /** How it is written; `"text"` by default. */
  format: Schema.optionalKey(Format),
});

/** What {@link Notes} `add` takes. */
export type AddInput = typeof AddInput.Type;

/** What {@link Notes} `edit` takes; what is left out stays. */
export const EditInput = Schema.Struct({
  /** What it says now. */
  body: Schema.optionalKey(Body),
  /** How it is written now. */
  format: Schema.optionalKey(Format),
});

/** What {@link Notes} `edit` takes. */
export type EditInput = typeof EditInput.Type;

const named = { noteId: NoteId, ...EntityRef.fields };

/** A note was written. */
export const Added = DomainEvent.make("notes.note.added", Schema.Struct(named));

/** A note was edited: which fields, not what they say. */
export const Edited = DomainEvent.make(
  "notes.note.edited",
  Schema.Struct({ ...named, changed: Schema.Array(Schema.NonEmptyString) }),
);

/** A note's text was removed for good. */
export const Erased = DomainEvent.make("notes.note.erased", Schema.Struct(named));

const touches = ({ entityKind, entityId }: EntityRef.EntityRef) => [{ entityKind, entityId }];

/** The events of notes for `AuditTrail.subscriber`, each also in the trail of the note's record. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = [
  AuditTrail.tracked(Added, { touches }),
  AuditTrail.tracked(Edited, { touches }),
  AuditTrail.tracked(Erased, { touches }),
];

/** A note as an effect-domain type and aggregate, for the layers that store it. */
export const entity: Entity.Entity<
  Note,
  NoteId,
  Entity.TypeOf<typeof ENTITY, typeof Note.fields>,
  DomainEvent.MessageOf<typeof Edited | typeof Erased>
> = Entity.make(ENTITY, Note, { events: [Edited, Erased] });

/** The persistence port of notes. */
export class NoteRepository extends Context.Service<
  NoteRepository,
  Repository.Port<Note, NoteId> &
    Entity.Repository<
      Note,
      NoteId,
      (typeof entity)["type"],
      DomainEvent.MessageOf<typeof Edited | typeof Erased>
    >
>()("@effect-biz/Notes/NoteRepository") {}

/** An in-memory {@link NoteRepository}, for tests and embedded hosts. */
export const layerRepositoryMemory: Layer.Layer<NoteRepository> = Layer.effect(
  NoteRepository,
  Effect.map(Memory.makeStore<NoteId, Note>(), (store) =>
    NoteRepository.of(Memory.repository(store, entity)),
  ),
);

class Edit extends Schema.TaggedClass<Edit, { readonly brand: unique symbol }>()("EditNote", {
  input: EditInput,
}) {}

class Erase extends Schema.TaggedClass<Erase, { readonly brand: unique symbol }>()(
  "EraseNote",
  {},
) {}

const aggregate = entity.aggregate
  .handles(Edit, (note, { input }, { id }) => {
    const { fields } = note;
    if (fields.erased) {
      return Effect.fail(
        new BizError.InvalidTransition({ entity: ENTITY, id, from: "erased", command: "edit" }),
      );
    }
    const next = {
      body: Option.orElse(Option.fromUndefinedOr(input.body), () => fields.body),
      format: input.format ?? fields.format,
    };
    const { entityKind, entityId } = fields;
    const changed = Array.filter(
      ["body", "format"] as const,
      (field) => !Equal.equals(next[field], fields[field]),
    );
    return Effect.succeed(
      Array.isReadonlyArrayNonEmpty(changed)
        ? Decision.accept(Type.patch(note, next), [
            Edited.happened({ noteId: id, entityKind, entityId, changed }),
          ])
        : Decision.unchanged,
    );
  })
  .handles(Erase, (note, _, { id }) => {
    const { erased, entityKind, entityId } = note.fields;
    return Effect.succeed(
      erased
        ? Decision.unchanged
        : Decision.accept(Type.patch(note, { body: Option.none(), erased: true }), [
            Erased.happened({ noteId: id, entityKind, entityId }),
          ]),
    );
  });

/** The errors of a command on a stored note. */
type ChangeError = BizError.NotFound | BizError.ConcurrencyConflict | BizError.Unavailable;

/** The notes on the current tenant's records. */
export class Notes extends Context.Service<
  Notes,
  {
    /** Writes a note on a record, as the current actor. */
    readonly add: (
      input: AddInput,
    ) => Effect.Effect<
      Note,
      BizError.ValidationError | BizError.ConcurrencyConflict | BizError.Unavailable,
      Tenancy.TenantContext | Actor.CurrentActor
    >;
    /** Edits a note, checked against `version` when given. An erased one is `InvalidTransition`. */
    readonly edit: (
      id: NoteId,
      input: EditInput,
      version?: number,
    ) => Effect.Effect<
      Note,
      ChangeError | BizError.ValidationError | BizError.InvalidTransition,
      Tenancy.TenantContext | Actor.CurrentActor
    >;
    /** The note with this id, erased or not. */
    readonly get: (
      id: NoteId,
    ) => Effect.Effect<Note, BizError.NotFound | BizError.Unavailable, Tenancy.TenantContext>;
    /** One page of the notes on a record, in the order written, without the erased ones. */
    readonly list: (
      entity: EntityRef.EntityRef,
      request?: Page.Request,
    ) => Effect.Effect<
      Page.Page<Note>,
      BizError.ValidationError | BizError.Unavailable,
      Tenancy.TenantContext
    >;
    /** Removes a note's text for good, checked against `version` when given. Again, it does nothing. */
    readonly erase: (
      id: NoteId,
      version?: number,
    ) => Effect.Effect<Note, ChangeError, Tenancy.TenantContext | Actor.CurrentActor>;
  }
>()("@effect-biz/Notes/Notes") {}

const make = Effect.fnUntraced(function* () {
  const notes = yield* NoteRepository;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const recorder = yield* EventRecorder.EventRecorder;
  const ids = yield* Id.IdGenerator;

  const change = (id: NoteId, command: Edit | Erase, version?: number) =>
    UnitOfWork.within(unitOfWork, notes.execute(aggregate, id, command, version)).pipe(
      Effect.provideService(EventRecorder.EventRecorder, recorder),
      Effect.catchTag("AlreadyExists", Effect.die),
    );

  return Notes.of({
    add: Effect.fn("Notes.add")(function* (raw) {
      const {
        entity: on,
        body,
        format,
      } = yield* BizError.decodeUnknown(Schema.toType(AddInput))(raw);
      const id = yield* Effect.provideService(Id.generate(NoteId), Id.IdGenerator, ids);
      const audit = yield* Audit.created;
      const note = new Note({
        id,
        ...on,
        format: format ?? "text",
        body: Option.some(body),
        erased: false,
        audit,
      });
      yield* UnitOfWork.within(
        unitOfWork,
        Effect.andThen(
          notes.insert(note),
          recorder.record(
            Added.of({
              aggregate: { kind: ENTITY, id, version: audit.version },
              payload: { noteId: id, ...on },
            }),
          ),
        ),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));

      return note;
    }),
    edit: Effect.fn("Notes.edit")(function* (id, raw, version) {
      const input = yield* BizError.decodeUnknown(Schema.toType(EditInput))(raw);
      return yield* change(id, new Edit({ input }), version);
    }),
    get: Effect.fn("Notes.get")((id) => notes.get(id)),
    list: Effect.fn("Notes.list")(({ entityKind, entityId }, request) =>
      notes.find({ eq: { entityKind, entityId, erased: false } }, request),
    ),
    erase: Effect.fn("Notes.erase")((id, version) =>
      Effect.catchTag(change(id, new Erase(), version), "InvalidTransition", Effect.die),
    ),
  });
});

/**
 * The {@link Notes} service over a {@link NoteRepository}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Notes from "@thomasfosterau/effect-biz/Notes";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const order = { entityKind: "SalesOrder", entityId: "0190a6e4-1c2d-7abc-8def-0000000000d1" };
 *
 * const program = Effect.gen(function* () {
 *   const notes = yield* Notes.Notes;
 *   const { id } = yield* notes.add({ entity: order, body: "Leave it at the side gate" });
 *   yield* notes.edit(id, { body: "Leave it at the **front** gate", format: "markdown" });
 *   const { items } = yield* notes.list(order);
 *   return items.map(({ format, audit }) => [format, audit.createdBy, audit.version]);
 * });
 *
 * const layer = Notes.layer.pipe(
 *   Layer.provide([
 *     Notes.layerRepositoryMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *   ]),
 *   Layer.provide(Id.layerSequential),
 * );
 * const listed = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("dispatch")),
 *   ),
 * );
 * console.log(listed); // [["markdown", "dispatch", 2]]
 * ```
 */
export const layer: Layer.Layer<
  Notes,
  never,
  NoteRepository | UnitOfWork.UnitOfWork | EventRecorder.EventRecorder | Id.IdGenerator
> = Layer.effect(Notes, make());
