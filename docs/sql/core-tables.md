# Core's tables in SQL

The SQL layers of core's own entities, on Postgres, SQLite and Cloudflare D1. Their tables are the module `"core"`, `Foundation.module`, which a host gives to [`Migrator.run`](migrations.md) and every domain module's module depends on.

| Layer | Provides | Tables (each with the `effect_biz_` prefix) |
| --- | --- | --- |
| `SqlCompanies.layer` | `Company.CompanyRepository` | `companies` |
| `SqlNumberSequences.layer` | `NumberSequence.NumberSequences`, `SequenceDefinitions` | `sequence_definitions`, `sequences` |
| `SqlOutbox.layer()` | `Outbox.Outbox`, `Subscriber.Inbox` | `outbox`, `outbox_deliveries`, `inbox` |
| `SqlNotes.layer` | `Notes.NoteRepository` | `notes` |
| `SqlAttachments.layer` | `Attachments.AttachmentRepository` | `attachments` |
| `SqlAuditTrail.layer` | `AuditTrail.AuditTrail` | `audit_entries` |

Each needs `SqlUnitOfWork.layer()`. `SqlNumberSequences.layer` also reads companies from a `CompanyRepository`.

## Events

What events, subscribers and the dispatcher do is in [core's guide](../core/events.md). Over SQL:

- **An event commits with its command.** `append` is an `INSERT` in the command's batch. An event is delivered after a crash because it is in the database, and the inbox entry that marks it handled is in the subscriber's own batch, so its effects happen once.
- **Any number of relays may run.** A claim is one statement. It leases each due delivery to the relay with an upsert, which checks again that the delivery is due, so two relays that find the same one do not both get it. There are no row locks to hold while a handler runs. A relay that dies loses its leases when they run out.
- **Run `SqlOutbox.purge` on a schedule**, such as daily. It deletes the events older than `olderThan` that every subscriber you list has handled, and their inbox entries. An event with a dead or unfinished delivery stays, until it is [handled, discarded or its subscriber forgotten](../core/events.md#what-was-not-handled). A subscriber you add later does not get the events already deleted.
- **A claim reads every event the outbox holds**, so the retention sets what polling costs. With 100,000 events, each handled by two subscribers, a claim that found nothing took about 0.2 seconds on Postgres 16 and 0.1 on SQLite, on a small cloud machine.

```ts skip-type-checking
// From a daily job: keep 30 days.
SqlOutbox.purge({ olderThan: "30 days", subscriptions: [sendReceipt, reserveStock] });
```

### Less polling on Postgres

`Dispatcher.layer` polls every `pollInterval` (1 second). With `SqlOutbox.layer({ notify: true })`, a commit that appends an event also notifies `SqlOutbox.channel`, and a relay given that as its `wake` drains at once, so it can poll less often. Keep some polling: no notification says that a retry is due. Notifying is off by default, because Postgres commits the transactions that notify one at a time.

```ts skip-type-checking
import { PgClient } from "@effect/sql-pg";
import { Config, Effect, Layer, Stream } from "effect";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";

const relay = Layer.unwrap(
  Effect.gen(function* () {
    const pg = yield* PgClient.PgClient;
    const pollInterval = yield* Config.Duration("OUTBOX_POLL_INTERVAL").pipe(
      Config.withDefault("30 seconds"),
    );
    return Dispatcher.layer(subscribers, {
      pollInterval,
      wake: Stream.unwrap(Effect.map(pg.listen(SqlOutbox.channel), Stream.fromQueue)),
    });
  }),
);
```

The `inbox` is for these events only. The marks of [a provider's webhooks](../core/webhooks.md) are in a table of their own, which this purge does not touch.

## Numbering

What sequences do is in [core's guide](../core/numbering.md). `sequences` holds one row for each company, document type and period.

- **Gap-less**: `next` reads the row, and stages `UPDATE … SET last = last + 1 WHERE … AND last = ?` in the command's batch (an `INSERT` for a period's first number). Two commands that read the same number conflict, and one runs again.
- **Gaps allowed**: one `INSERT … ON CONFLICT DO UPDATE SET last = last + 1 RETURNING last` takes the number at once.

## Notes, attachments and the audit trail

What these are is in [core's guide](../core/records.md). A file's bytes are never in the database: give `Attachments.layer()` your own `BlobStore`. `audit_entries` has a row for each record an event touched, and is not purged with the outbox, so it grows with the events you give `AuditTrail.subscriber`.
