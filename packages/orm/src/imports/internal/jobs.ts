/** What `ImportJobs` does, over the stores and the host's file storage. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportJobEvent from "@thomasfosterau/effect-biz/imports/ImportJobEvent";
import type * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportPlan from "@thomasfosterau/effect-biz/imports/ImportPlan";
import {
  documents,
  expecting,
  happened,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Struct from "effect/Struct";
import { failed, rows, type Settled } from "./rows.js";
import * as files from "./files.js";
import { ImportsStores } from "./stores.js";
import { ChoiceId, ChoiceRow } from "./tables.js";

type Job = ImportJob.ImportJob;

type Event = DomainEvent.DomainEvent<string, ImportJobEvent.Payload, unknown>;

const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({ code: `imports.${code}`, reason });

/** A job whose rows are about to be gone through, from the first. */
const restarted = (job: Job, status: ImportJob.Status): Job =>
  new ImportJob.ImportJob(
    patched(job, { status, pass: job.pass + 1, done: 0, counts: ImportJob.noCounts }),
  );

/** A job with what came of some more of its rows; `finished` once there are no others. */
const advanced = (job: Job, settled: ReadonlyArray<Settled>, finished: ImportJob.Status): Job => {
  const done = job.done + settled.length;
  return new ImportJob.ImportJob(
    patched(job, {
      done,
      counts: Record.map(
        job.counts,
        (count, outcome) => count + Array.countBy(settled, (each) => each.outcome === outcome),
      ),
      status: done >= job.rows ? finished : job.status,
    }),
  );
};

const isOver = ({ status }: Job) => status === "completed" || status === "cancelled";

/** Where a job's file is. */
const fileOf = (id: ImportJob.ImportJobId) =>
  Effect.map(Tenancy.currentTenant, (tenantId) => `${tenantId}/${id}`);

/** What `ImportJobs` calls. */
export const jobs = Effect.fnUntraced(function* () {
  const { jobs: repository, problems, mappings, choices } = yield* ImportsStores;
  const importers = yield* Importer.Importers;
  const blobs = yield* BlobStore.BlobStore;
  const digest = yield* Digest.Digest;
  const { settle, saveApart } = yield* rows();
  const { unitOfWork, recorder, ids } = yield* lifecycleTools;
  const { load, insert, save } = documents(ImportJob.ENTITY, repository, recorder);

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);
  const store = (current: Job, next: Job, events: ReadonlyArray<Event>) =>
    save(current, {
      next,
      events: Array.map(events, (event) => happened(event, ImportJobEvent.payloadOf(next))),
    });
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  const discard = (id: ImportJob.ImportJobId) =>
    Effect.flatMap(fileOf(id), (key) => blobs.delete(key));

  /** What is to be done with a job's file. */
  const planOf = Effect.fnUntraced(function* ({ id, importer, delimiter, columns }: Job) {
    const known = yield* importers.get(importer);
    const stored = yield* Effect.flatMap(fileOf(id), (key) => blobs.get(key));
    const file = yield* Effect.fromOption(stored, () =>
      violation("file-missing", "The file of the import is gone"),
    );
    const plan = yield* Effect.fromResult(
      ImportPlan.make(known, {
        content: yield* files.open(known, id, file),
        delimiter,
        columns: Option.some(columns),
      }),
    );

    return { importer: known, plan };
  });

  /** Keeps why a row was refused. */
  const report = (job: Job, row: ImportPlan.Row, { faults }: Settled) =>
    Effect.forEach(
      faults,
      Effect.fnUntraced(function* ({ field, code, message, matches, line = row.line }) {
        const problem = new ImportJob.Problem({
          id: yield* generate(ImportJob.ProblemId),
          importJobId: job.id,
          pass: job.pass,
          line,
          column: Option.flatMap(field, (name) => Record.get(job.columns, name)),
          field,
          code,
          message,
          matches: Option.fromUndefinedOr(matches),
          audit: yield* Audit.created,
        });
        yield* problems.insert(problem).pipe(Effect.catchTag("AlreadyExists", Effect.die));
      }),
      { concurrency: 1, discard: true },
    );

  const mapped = Effect.fnUntraced(function* ({
    importer,
    mappingId,
    columns,
  }: ImportJob.StartInput) {
    if (mappingId === undefined) return Option.fromUndefinedOr(columns);
    yield* refuseIf(columns !== undefined, () =>
      BizError.invalid(["columns"], "Give a kept mapping or the columns, not both"),
    );
    const mapping = yield* mappings.get(mappingId);
    yield* refuseIf(mapping.importer !== importer || Audit.isArchived(mapping), () =>
      BizError.invalid(["mappingId"], "Not an active mapping of this importer"),
    );

    return Option.some(mapping.columns);
  });

  const start = Effect.fnUntraced(function* (input: ImportJob.StartInput) {
    const importer = yield* importers.get(input.importer);
    const delimiter = input.delimiter ?? ",";
    const plan = yield* Effect.fromResult(
      ImportPlan.make(importer, {
        content: input.content,
        delimiter,
        columns: yield* mapped(input),
      }),
    );
    const job = new ImportJob.ImportJob({
      id: yield* generate(ImportJob.ImportJobId),
      companyId: yield* Tenancy.currentCompany,
      importer: importer.name,
      source: input.source,
      fileName: input.fileName,
      delimiter,
      columns: plan.columns,
      onChange: input.onChange ?? "update",
      status: "checking",
      pass: 1,
      rows: plan.rows.length,
      done: 0,
      counts: ImportJob.noCounts,
      audit: yield* Audit.created,
    });
    const content = yield* files.seal(importer, job.id, input.content);
    const checksum = yield* digest.digestHex(Digest.sha256, content);
    const key = yield* fileOf(job.id);
    const put = blobs.put(key, {
      content,
      contentType: "text/csv; charset=utf-8",
      size: content.byteLength,
      checksum,
    });
    // Uninterruptible from the end of `put` to the end of the commit, so that no file is left alone.
    return yield* Effect.uninterruptibleMask((restore) =>
      restore(put).pipe(
        Effect.andThen(
          transact(
            insert({
              next: job,
              events: [happened(ImportJobEvent.Started, ImportJobEvent.payloadOf(job))],
            }),
          ),
        ),
        Effect.onError(() => Effect.ignore(blobs.delete(key))),
      ),
    );
  });

  /** Readies a job to have its rows checked, or to have them go on being checked. */
  const beginCheck = (id: ImportJob.ImportJobId) =>
    transact(
      Effect.gen(function* () {
        const job = yield* load(id);
        yield* expecting(ImportJob.ENTITY, job, ["checking", "checked"], "check");

        return job.status === "checked" ? yield* store(job, restarted(job, "checking"), []) : job;
      }),
    );

  const check = Effect.fnUntraced(function* (
    id: ImportJob.ImportJobId,
    { rows: limit = ImportJob.defaultRows }: ImportJob.BatchInput = {},
  ) {
    const { importer, plan } = yield* planOf(yield* beginCheck(id));
    return yield* transact(
      Effect.gen(function* () {
        const job = yield* load(id);
        // Another call finished the pass, or something else became of the import.
        if (job.status !== "checking") return job;
        const batch = Array.take(Array.drop(plan.rows, job.done), limit);
        const settled = yield* Effect.forEach(
          batch,
          (row) =>
            settle(importer, job, row, { isDry: true, skipsForbidden: true }).pipe(
              Effect.tap((outcome) => report(job, row, outcome)),
            ),
          { concurrency: 1 },
        ).pipe(Tenancy.withCompany(job.companyId));
        const next = advanced(job, settled, "checked");
        return yield* store(job, next, [
          next.status === "checked" ? ImportJobEvent.Checked : ImportJobEvent.Progressed,
        ]);
      }),
    );
  });

  /** Keeps what is to be done with a row, in place of what was. */
  const keepChoice = (importJobId: ImportJob.ImportJobId) =>
    Effect.fnUntraced(function* ({ line, choice }: ImportJob.ChooseInput["choices"][number]) {
      const { items } = yield* choices
        .find({ eq: { importJobId, line } }, { limit: 1 })
        .pipe(Effect.catchTag("ValidationError", Effect.die));
      const before = Array.head(items);
      yield* Option.isSome(before)
        ? choices.update(new ChoiceRow(patched(before.value, { choice })))
        : choices
            .insert(
              new ChoiceRow({
                id: yield* generate(ChoiceId),
                importJobId,
                line,
                choice,
                audit: yield* Audit.created,
              }),
            )
            .pipe(Effect.catchTag("AlreadyExists", Effect.die));
    });

  const choose = (id: ImportJob.ImportJobId, input: ImportJob.ChooseInput) =>
    transact(
      Effect.gen(function* () {
        const job = yield* load(id);
        yield* expecting(ImportJob.ENTITY, job, ["checking", "checked"], "choose");
        const importer = yield* importers.get(job.importer);
        yield* refuseIf(!importer.canMatch, () =>
          violation("no-matches", "The importer looks for no matches to choose between"),
        );
        const lines = Array.map(input.choices, ({ line }) => line);
        yield* refuseIf(Array.dedupe(lines).length < lines.length, () =>
          BizError.invalid(["choices"], "A line has two choices"),
        );
        yield* Effect.forEach(input.choices, keepChoice(id), { concurrency: 1, discard: true });

        return yield* store(job, restarted(job, "checking"), []);
      }),
    );

  /** Readies a job to have its rows saved, or to have them go on being saved. */
  const beginCommit = (id: ImportJob.ImportJobId, skipFailed: boolean) =>
    transact(
      Effect.gen(function* () {
        const job = yield* load(id);
        yield* expecting(ImportJob.ENTITY, job, ["checked", "committing", "completed"], "commit");
        if (job.status !== "checked") return job;
        yield* refuseIf(job.counts.failed > 0 && !skipFailed, () =>
          violation("rows-failed", "Some rows failed the check, and were not said to be skipped"),
        );
        return yield* store(job, restarted(job, "committing"), []);
      }),
    );

  /** Saves the row that a job has come to, in one commit with what the job says of it. */
  const commitNext = Effect.fnUntraced(function* (
    id: ImportJob.ImportJobId,
    { importer, plan }: Effect.Success<ReturnType<typeof planOf>>,
    { isLast, skipFailed }: { readonly isLast: boolean; readonly skipFailed: boolean },
  ) {
    const seen = yield* load(id);
    const next = Array.get(plan.rows, seen.done);
    if (seen.status !== "committing" || Option.isNone(next)) return seen;
    const row = next.value;
    const pass = { isDry: false, skipsForbidden: skipFailed };

    /** Counts what comes of the row, unless another call has gone past it. */
    const counting = <E, R>(settling: (job: Job) => Effect.Effect<Settled, E, R>) =>
      transact(
        Effect.gen(function* () {
          const job = yield* load(id);
          if (job.status !== "committing" || job.done !== seen.done) return job;
          const settled = yield* settling(job).pipe(Tenancy.withCompany(job.companyId));
          yield* report(job, row, settled);
          const counted = advanced(job, [settled], "completed");
          return yield* store(job, counted, [
            ...(counted.status === "completed" ? [ImportJobEvent.Completed] : []),
            ...(counted.status === "committing" && isLast ? [ImportJobEvent.Progressed] : []),
          ]);
        }),
      );
    const saving = Effect.gen(function* () {
      if (Option.isNone(importer.ownCommits))
        return yield* counting((job) => settle(importer, job, row, pass));
      const apart = yield* saveApart(importer, seen, row, pass).pipe(
        Tenancy.withCompany(seen.companyId),
      );
      return yield* counting((job) =>
        apart.outcome === "failed"
          ? Effect.succeed(apart)
          : settle(importer, job, row, { ...pass, saved: apart.saved }),
      );
    });

    return yield* saving.pipe(
      // The row is in the way of another record, however often it is tried.
      Effect.catchTag("ConcurrencyConflict", (conflict) =>
        counting(() => Effect.succeed(failed(Importer.faultsOf(conflict)))),
      ),
    );
  });

  const commit = Effect.fnUntraced(function* (
    id: ImportJob.ImportJobId,
    { rows: limit = ImportJob.defaultRows, skipFailed = false }: ImportJob.CommitInput = {},
  ) {
    const begun = yield* beginCommit(id, skipFailed);
    const finished = (job: Job) => Effect.as(discard(id), job);
    if (begun.status === "completed") return yield* finished(begun);
    const planned = yield* planOf(begun);
    const from = (job: Job, left: number): ReturnType<typeof commitNext> =>
      left === 0 || job.status !== "committing"
        ? Effect.succeed(job)
        : Effect.flatMap(commitNext(id, planned, { isLast: left === 1, skipFailed }), (next) =>
            from(next, left - 1),
          );
    const job = yield* from(begun, limit);

    return isOver(job) ? yield* finished(job) : job;
  });

  const implementation: ImportJobs.Implementation = {
    importers: Effect.succeed(
      Array.map(
        importers.all,
        Struct.pick(["name", "entity", "scope", "key", "canUpdate", "canMatch", "fields"]),
      ),
    ),
    start,
    check,
    choose,
    commit,
    cancel: (id) =>
      transact(
        Effect.gen(function* () {
          const job = yield* load(id);
          yield* expecting(
            ImportJob.ENTITY,
            job,
            ["checking", "checked", "committing", "cancelled"],
            "cancel",
          );
          return yield* store(job, new ImportJob.ImportJob(patched(job, { status: "cancelled" })), [
            ImportJobEvent.Cancelled,
          ]);
        }),
      ).pipe(Effect.tap(() => discard(id))),
    get: (id) => repository.get(id),
    find: (query, request) => repository.find(query, request),
    problems: Effect.fnUntraced(function* (id, request) {
      const { pass } = yield* repository.get(id);
      return yield* problems.find(
        { eq: { importJobId: id, pass }, sort: [{ field: "line", direction: "asc" }] },
        request,
      );
    }),
  };
  return implementation;
});
