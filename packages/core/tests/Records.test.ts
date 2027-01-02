import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Actor from "../src/Actor.ts";
import * as Attachments from "../src/Attachments.ts";
import * as Audit from "../src/Audit.ts";
import * as AuditTrail from "../src/AuditTrail.ts";
import * as BizError from "../src/BizError.ts";
import * as BlobStore from "../src/BlobStore.ts";
import * as SecretStore from "../src/SecretStore.ts";
import * as Dispatcher from "../src/Dispatcher.ts";
import * as DomainEvent from "../src/DomainEvent.ts";
import * as EventRecorder from "../src/EventRecorder.ts";
import * as Id from "../src/Id.ts";
import * as Notes from "../src/Notes.ts";
import * as Page from "../src/Page.ts";
import * as Retention from "../src/Retention.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as Testing from "../src/Testing.ts";
import * as UnitOfWork from "../src/UnitOfWork.ts";
import { tenant } from "./events.fixtures.ts";
import { recordsLayer, recordsOver } from "./records.fixtures.ts";

const fresh = { buildPerTest: true, excludeTestServices: true };

const record = { entityKind: "Ticket", entityId: "t-1" };

const asUser = <A, E, Requires>(self: Effect.Effect<A, E, Requires>) =>
  self.pipe(Tenancy.withTenant(tenant), Actor.withActor(Actor.system("records-test")));

const attach = (input: Partial<Attachments.AddInput> = {}) =>
  Attachments.Attachments.use((attachments) =>
    attachments.add({
      entity: record,
      name: "report.pdf",
      contentType: "application/pdf",
      content: Uint8Array.of(1, 2, 3),
      ...input,
    }),
  );

/** A blob store in memory, whose blobs the test can see and change. */
class Bucket extends Context.Service<Bucket, Ref.Ref<Record.ReadonlyRecord<string, Uint8Array>>>()(
  "test/Bucket",
) {}

const layerBucket = Layer.effect(Bucket, Ref.make<Record.ReadonlyRecord<string, Uint8Array>>({}));

const bucketStore = (put: Effect.Effect<void, BizError.Unavailable> = Effect.void) =>
  Layer.effect(
    BlobStore.BlobStore,
    Effect.map(Effect.service(Bucket), (bucket) =>
      BlobStore.BlobStore.of({
        put: (key, { content }) =>
          Effect.andThen(Ref.update(bucket, Record.set(key, content)), put),
        get: (key) => Effect.map(Ref.get(bucket), Record.get(key)),
        delete: (key) => Ref.update(bucket, Record.remove(key)),
      }),
    ),
  );

const keys = Effect.flatMap(Effect.service(Bucket), (bucket) =>
  Effect.map(Ref.get(bucket), Record.keys),
);

layer(recordsLayer, fresh)("the records contract over Memory", (it) => {
  Array.forEach(Testing.recordsContract(), (contractCase) =>
    it.effect(contractCase.name, () => contractCase.run),
  );
});

layer(recordsLayer, fresh)(
  "the repository contracts of notes and attachments over Memory",
  (it) => {
    const notes = Testing.repositoryContract({
      repository: Effect.service(Notes.NoteRepository),
      make: Effect.gen(function* () {
        return new Notes.Note({
          id: yield* Id.generate(Notes.NoteId),
          ...record,
          format: "text",
          body: Option.some("contract"),
          erased: false,
          audit: yield* Audit.created,
        });
      }),
      change: (note) => new Notes.Note({ ...Struct.omit(note, ["format"]), format: "markdown" }),
    });
    const attachments = Testing.repositoryContract({
      repository: Effect.service(Attachments.AttachmentRepository),
      make: Effect.gen(function* () {
        return new Attachments.Attachment({
          id: yield* Id.generate(Attachments.AttachmentId),
          ...record,
          file: Option.none(),
          erased: false,
          audit: yield* Audit.created,
        });
      }),
      change: (attachment) =>
        new Attachments.Attachment({ ...Struct.omit(attachment, ["erased"]), erased: true }),
    });
    Array.forEach(notes, ({ name, run }) => it.effect(`notes: ${name}`, () => run));
    Array.forEach(attachments, ({ name, run }) => it.effect(`attachments: ${name}`, () => run));
  },
);

layer(BlobStore.layerMemory, fresh)("the blob store contract over Memory", (it) => {
  Array.forEach(Testing.blobStoreContract(), (contractCase) =>
    it.effect(contractCase.name, () => contractCase.run),
  );
});

layer(SecretStore.layerMemory, fresh)("the secret store contract over Memory", (it) => {
  Array.forEach(Testing.secretStoreContract(), (contractCase) =>
    it.effect(contractCase.name, () => contractCase.run),
  );
});

describe("Attachments", () => {
  layer(
    recordsLayer,
    fresh,
  )((it) => {
    it.effect.each([
      ["a path", { name: "../secrets.txt" }],
      ["a Windows path", { name: "C:\\secrets.txt" }],
      ["a line break in the name", { name: "a\r\nX-Header: b" }],
      ["a media type with a line break", { contentType: "text/plain\r\nX-Header: b" }],
      ["a media type without a subtype", { contentType: "text" }],
      ["more bytes than are taken", { content: new Uint8Array(1001) }],
    ] as const)("refuses %s", ([, input]) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(attach(input));
        expect(error._tag).toBe("ValidationError");
      }).pipe(asUser),
    );

    it.effect("takes a name in any script and a media type with a parameter", () =>
      Effect.gen(function* () {
        const { file } = yield* attach({
          name: "請求書 (März).txt",
          contentType: "text/plain; charset=utf-8",
          content: new Uint8Array(1000),
        });
        expect(Option.map(file, ({ size }) => size)).toEqual(Option.some(1000));
      }).pipe(asUser),
    );
  });

  layer(
    recordsOver(bucketStore()).pipe(Layer.provideMerge(layerBucket)),
    fresh,
  )((it) => {
    it.effect("refuses content that is not what was attached, and content that is gone", () =>
      Effect.gen(function* () {
        const attachments = yield* Attachments.Attachments;
        const bucket = yield* Bucket;
        const { id } = yield* attach();
        expect(yield* keys).toEqual([`${tenant}/${id}`]);
        yield* Ref.set(bucket, { [`${tenant}/${id}`]: Uint8Array.of(1, 2, 4) });
        const changed = yield* Effect.flip(attachments.content(id));
        expect(changed).toMatchObject({ code: "attachments.checksum-mismatch" });
        yield* Ref.set(bucket, {});
        expect((yield* Effect.flip(attachments.content(id)))._tag).toBe("NotFound");
      }).pipe(asUser),
    );

    it.effect("deletes the content of an erased file", () =>
      Effect.gen(function* () {
        const attachments = yield* Attachments.Attachments;
        const { id } = yield* attach();
        yield* attachments.erase(id);
        expect(yield* keys).toEqual([]);
      }).pipe(asUser),
    );
  });

  /** Attachments whose commit ends as given, over a bucket the test sees. */
  const committing = (
    commit: Effect.Effect<never, BizError.Unavailable | BizError.ValidationError>,
    put?: Effect.Effect<void, BizError.Unavailable>,
  ) =>
    Attachments.layer().pipe(
      Layer.provide(Layer.succeed(EventRecorder.EventRecorder, { record: () => commit })),
      Layer.provide(recordsOver(bucketStore(put))),
      Layer.provideMerge(layerBucket),
    );

  layer(
    committing(Effect.fail(BizError.invalid([], "refused"))),
    fresh,
  )((it) => {
    it.effect("deletes the content when the attachment could not be committed", () =>
      Effect.gen(function* () {
        expect((yield* Effect.flip(attach()))._tag).toBe("ValidationError");
        expect(yield* keys).toEqual([]);
      }).pipe(asUser),
    );
  });

  layer(
    committing(Effect.fail(new BizError.Unavailable({ service: "Database" }))),
    fresh,
  )((it) => {
    it.effect("keeps the content when the commit may have applied", () =>
      Effect.gen(function* () {
        expect((yield* Effect.flip(attach()))._tag).toBe("Unavailable");
        expect(yield* keys).toHaveLength(1);
      }).pipe(asUser),
    );
  });

  layer(
    committing(Effect.die("never committed"), Effect.never),
    fresh,
  )((it) => {
    it.effect("deletes what an interrupted upload stored", () =>
      Effect.gen(function* () {
        const upload = yield* Effect.forkChild(attach());
        yield* Effect.repeat(Effect.andThen(Effect.yieldNow, keys), {
          until: Array.isReadonlyArrayNonEmpty,
        });
        yield* Fiber.interrupt(upload);
        expect(yield* keys).toEqual([]);
      }).pipe(asUser),
    );
  });
});

describe("Notes", () => {
  layer(
    recordsLayer,
    fresh,
  )((it) => {
    it.effect("refuses a blank note", () =>
      Effect.gen(function* () {
        const notes = yield* Notes.Notes;
        const error = yield* Effect.flip(notes.add({ entity: record, body: "  " }));
        expect(error._tag).toBe("ValidationError");
      }).pipe(asUser),
    );

    it.effect("an edit that changes nothing writes nothing", () =>
      Effect.gen(function* () {
        const notes = yield* Notes.Notes;
        const { id } = yield* notes.add({ entity: record, body: "same" });
        const edited = yield* notes.edit(id, { body: "same", format: "text" });
        expect(edited.audit.version).toBe(1);
      }).pipe(asUser),
    );
  });
});

describe("AuditTrail", () => {
  const Repriced = DomainEvent.make(
    "test.item.repriced",
    Schema.Struct({ listId: Schema.String, from: Schema.String, to: Schema.String }),
  );
  const repriced = AuditTrail.tracked(Repriced, {
    touches: ({ listId }) => [
      { entityKind: "PriceList", entityId: listId },
      { entityKind: "Item", entityId: "i-1" },
    ],
    changes: ({ from, to }) => [
      new AuditTrail.FieldChange({ field: "price", from: Option.some(from), to: Option.some(to) }),
    ],
  });
  const reprice = (company = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")) =>
    UnitOfWork.transaction(
      EventRecorder.record(
        Repriced.of({
          aggregate: { kind: "Item", id: "i-1", version: 2 },
          payload: { listId: "l-1", from: "1.00", to: "2.00" },
        }),
      ),
    ).pipe(Tenancy.withCompany(company));

  layer(
    recordsLayer,
    fresh,
  )((it) => {
    it.effect("keeps an event once for each record it touched, with the values it carries", () =>
      Effect.gen(function* () {
        const trail = yield* AuditTrail.AuditTrail;
        const dispatcher = yield* Dispatcher.make([yield* AuditTrail.subscriber([repriced])]);
        const { eventId, companyId } = yield* reprice();
        yield* dispatcher.drain;
        const item = yield* trail.of({ entityKind: "Item", entityId: "i-1" });
        const list = yield* trail.of({ entityKind: "PriceList", entityId: "l-1" });
        expect(item.items).toEqual(list.items);
        expect(item.items).toMatchObject([
          {
            eventId,
            companyId,
            changes: [{ field: "price", from: Option.some("1.00"), to: Option.some("2.00") }],
          },
        ]);
      }).pipe(asUser),
    );

    it.effect("refuses a cursor of another list", () =>
      Effect.gen(function* () {
        const trail = yield* AuditTrail.AuditTrail;
        const cursors = [
          Page.encodeCursor({ sort: "", keys: [], id: "x" }),
          Page.encodeCursor({ sort: "occurredAt:asc", keys: [Option.some("x")], id: "x" }),
        ];
        const errors = yield* Effect.forEach(
          cursors,
          (cursor) => Effect.flip(trail.of(record, { cursor })),
          { concurrency: 1 },
        );
        expect(Array.map(errors, ({ _tag }) => _tag)).toEqual([
          "ValidationError",
          "ValidationError",
        ]);
      }).pipe(asUser),
    );
  });
});

it("names a downloaded file so that no name breaks out of its header", () => {
  const dispositionOf = (name: string) => Attachments.downloadHeaders(name)["content-disposition"];
  expect(dispositionOf('a".html; x="\u{1F600}')).toBe(
    `attachment; filename="a_.html; x=__"; filename*=UTF-8''a%22.html%3B%20x%3D%22%F0%9F%98%80`,
  );
  // A lone surrogate, which `encodeURIComponent` throws on.
  expect(dispositionOf("(\uD800)'.txt")).toBe(
    `attachment; filename="(_)'.txt"; filename*=UTF-8''%28%EF%BF%BD%29%27.txt`,
  );
});

describe("Retention", () => {
  layer(
    recordsLayer,
    fresh,
  )((it) => {
    it.effect("purges more than a page of notes, inside a caller's transaction too", () =>
      Effect.gen(function* () {
        const notes = yield* Notes.Notes;
        const count = Page.maxLimit + 1;
        yield* Effect.forEach(
          Array.range(1, count),
          (total) => notes.add({ entity: record, body: `note ${total}` }),
          { concurrency: 1, discard: true },
        );
        const purged = yield* UnitOfWork.transaction(Retention.purge([record, record]));
        expect(purged.notes).toBe(count);
        expect((yield* notes.list(record)).items).toEqual([]);
      }).pipe(asUser),
    );
  });
});
