# Notes, attachments and the audit trail

Three things that any record can have, whatever module it belongs to: notes people write on it, files they attach to it, and the history of what happened to it. Each names its record by an [`EntityRef`](../../packages/core/src/EntityRef.ts): the kind of entity and its id.

```ts
import { Effect, Layer } from "effect";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Notes from "@thomasfosterau/effect-biz/Notes";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Retention from "@thomasfosterau/effect-biz/Retention";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";

const ticket = { entityKind: "Ticket", entityId: "0190a6e4-1c2d-7abc-8def-0000000000d1" };

const program = Effect.gen(function* () {
  const notes = yield* Notes.Notes;
  const attachments = yield* Attachments.Attachments;
  const trail = yield* AuditTrail.AuditTrail;

  yield* notes.add({ entity: ticket, body: "Asked for the **serial number**", format: "markdown" });
  yield* attachments.add({
    entity: ticket,
    name: "photo.png",
    contentType: "image/png",
    content: Uint8Array.of(137, 80, 78, 71),
  });
  yield* Retention.purge([ticket]);

  // The host's dispatcher does this in the background.
  const dispatcher = yield* Dispatcher.make([
    yield* AuditTrail.subscriber([
      ...Notes.auditTrail,
      ...Attachments.auditTrail,
      ...Retention.auditTrail,
    ]),
  ]);
  yield* dispatcher.drain;

  const { items } = yield* trail.of(ticket);
  return items.map(({ type }) => type);
});

const layer = Layer.mergeAll(Notes.layer, Attachments.layer()).pipe(
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      Notes.layerRepositoryMemory,
      Attachments.layerRepositoryMemory,
      BlobStore.layerMemory,
      AuditTrail.layerMemory,
      Outbox.layerMemory,
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      Id.layerSequential,
    ),
  ),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("support")),
  ),
).then(console.log);
// ["notes.note.added", "attachments.attachment.added", "notes.note.erased",
//  "attachments.attachment.erased", "retention.records.purged"]
```

## Who may use them

None of these services asks a policy, or checks that the record exists: only the module that owns the record knows who may read it. Call them from that module's service, or from a handler of yours, after its own authorisation. Do not put them on an API as they are.

A note or an attachment is fetched by its own id, so check whose it is before you return it: `get` gives its `entityKind` and `entityId`, and those are what to authorise.

## Notes

A note is plain text or Markdown. Its `audit` fields say who wrote it, who last edited it, and when. Markdown is stored as typed, so whatever renders it must make it safe.

`erase` removes the text for good and leaves the note's id, author and times. An erased note is not listed, and cannot be edited.

## Attachments

What is known of a file (its name, media type, size and SHA-256) is in the database. Its bytes are in the host's `BlobStore`.

- **`add`** stores the bytes, then commits the attachment. If the commit is refused, or the upload is interrupted, it deletes the bytes again. If the database is unreachable at the commit, the attachment may have been stored, so the bytes stay. Inside a transaction of your own that fails later, they stay too. Either way the worst case is bytes that nothing names, never an attachment without its bytes.
- **`content`** checks the bytes against the SHA-256 before it returns them. Bytes that changed are refused with `attachments.checksum-mismatch`.
- **`listMany`** gives every file on several records of one kind, for a page of them.
- **`erase`** deletes the bytes, and then the file's name and the rest.
- **Size.** A file is held in memory whole, so `Attachments.layer({ maxBytes })` limits it, to 25 MiB by default. Limit the request's body to about the same before you read it.

The name and media type are what the uploader said. Serve a file as `application/octet-stream` with `Attachments.downloadHeaders(name)` (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and no shared caching), and best from another origin: an HTML or SVG file shown inline runs its scripts as your page. Nothing here scans a file for malware.

### Writing a blob store

`BlobStore.BlobStore` is three functions over keys of the form `<tenant id>/<attachment id>`: `put`, `get` and `delete`. This one keeps blobs under a folder:

```ts skip-type-checking
import { BizError, BlobStore } from "@thomasfosterau/effect-biz";
import { Effect, FileSystem, Layer, Option, Path } from "effect";

const unavailable = () => new BizError.Unavailable({ service: "BlobStore" });

const layerFolder = (folder: string) =>
  Layer.effect(
    BlobStore.BlobStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const fileOf = (key: string) => path.join(folder, key);
      return BlobStore.BlobStore.of({
        put: (key, { content }) =>
          fs
            .makeDirectory(path.dirname(fileOf(key)), { recursive: true })
            .pipe(Effect.andThen(fs.writeFile(fileOf(key), content)), Effect.mapError(unavailable)),
        get: (key) =>
          Effect.gen(function* () {
            return (yield* fs.exists(fileOf(key)))
              ? Option.some(yield* fs.readFile(fileOf(key)))
              : Option.none();
          }).pipe(Effect.mapError(unavailable)),
        delete: (key) => fs.remove(fileOf(key), { force: true }).pipe(Effect.mapError(unavailable)),
      });
    }),
  );
```

For S3 or R2, `put` can send `contentType`, and `checksum` as the SHA-256 for the service to verify. Keep the bucket private, and turn off versioning or expire old versions, or an erased file is still there. Run `Testing.blobStoreContract()` against your adapter.

## The audit trail

`trail.of(record)` lists every event that touched a record, the earliest first, a page at a time: what happened, when, who did it, and which fields changed.

The trail is built from [domain events](events.md) by one subscriber, `AuditTrail.subscriber(events)`, that you give to your dispatcher. Nothing else writes to it. So an entry appears once its event is delivered, normally within a second, and a change that records no event is not in the trail. An event delivered twice is in it once.

Give the subscriber every event you want kept. An event given on its own is in the trail of its aggregate. To add it to other records' trails, or to say which values changed, wrap it with `AuditTrail.tracked`:

```ts skip-type-checking
AuditTrail.subscriber([
  ...PartyEvent.auditTrail,
  ...TicketEvent.auditTrail,
  OrderConfirmed,
  AuditTrail.tracked(CommentPosted, {
    touches: ({ projectId }) => [{ entityKind: "Project", entityId: projectId }],
  }),
  ...Notes.auditTrail,
  ...Attachments.auditTrail,
  ...Retention.auditTrail,
]);
```

Every module lists its events as `auditTrail`, one list in each of its `…Event` files: `PartyEvent.auditTrail`, `SalesOrderEvent.auditTrail`. Each event is in the trail of its own record, and in those of the records it changed too, or is a part of. So a merge is in the trail of every party merged, and an internal note in its ticket's. An order is not in its customer's trail: it is about the customer, and changes nothing of theirs. Use `AuditTrail.trackedAll` to list the events of a module of your own. [The example host](../../examples/host/src/Events.ts) keeps them all.

`touches` may be an effect, for an event that does not say what it touched. An event given more than once is in the trails that each of its definitions names, so a module can add to another's: [tickets](../service/tickets.md#files) do for the files on their messages.

By default an entry's `changes` are the field names in the payload's `changed`, as the `updated` events of these packages have. They have no values, because events carry no personal data. `changes` can give `from` and `to` for an event of yours that has them. Keep personal data out of them: a purge does not touch the trail.

An event type you add later is in the trail from then on, not before.

## Erasing personal data

`Retention.purge(records)` erases every note and attachment on the records you give, and records `retention.records.purged` with how many there were. For a privacy request, give it the person's party and every other record of theirs: only the host knows them all. If it fails part-way, run it again.

It covers what this guide describes. The party's own fields, a module's own text and your backups are separate. A subscriber to the event is a place to erase your own copies.

## Storage

The memory layers are for tests. [`SqlNotes`, `SqlAttachments` and `SqlAuditTrail`](../sql/core-tables.md) store all but the bytes in Postgres, SQLite or D1.
