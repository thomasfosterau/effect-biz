/** What comes of one row of a file: nothing here knows of the job that it is a row of. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportPlan from "@thomasfosterau/effect-biz/imports/ImportPlan";
import * as ImportReference from "@thomasfosterau/effect-biz/imports/ImportReference";
import { patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ImportsStores } from "./stores.js";
import { ReferenceRow } from "./tables.js";

/** What came of a row, and why where it failed. */
export interface Settled {
  readonly outcome: ImportJob.Outcome;
  readonly faults: ReadonlyArray<Importer.Fault>;
  /** The record that it was saved as in commits before the import's, if it was. */
  readonly saved: Option.Option<string>;
}

/** What of a job its rows are saved by. */
type Job = Pick<ImportJob.ImportJob, "id" | "companyId" | "source" | "onChange">;

/** A row was refused. */
class Refused extends Data.TaggedError("Refused")<{
  readonly faults: ReadonlyArray<Importer.Fault>;
}> {}

/** What a dry run ends each save with, so that the unit of work drops what it stored. */
class Undone extends Data.TaggedError("Undone") {}

/** How rows are gone through. */
interface Pass {
  /** Whether nothing is to be saved. */
  readonly isDry: boolean;
  /** Whether a row that the caller may not save is a failed one. */
  readonly skipsForbidden: boolean;
  /** The record that it was saved as already, in commits before this one. */
  readonly saved?: Settled["saved"];
}

/** An error that may be no fault of the row. */
const isStop = Schema.is(
  Schema.Union([BizError.Unavailable, BizError.ConcurrencyConflict, BizError.Forbidden]),
);

/** What a row stops a pass with. */
type Stop = BizError.Unavailable | BizError.ConcurrencyConflict | BizError.Forbidden;

/** Whether a pass goes no further than an error: another try, or another caller, may get past it. */
const stops = ({ _tag }: Stop, { isDry, skipsForbidden }: Pass): boolean => {
  if (_tag === "Unavailable") return true;
  return !isDry && (_tag === "ConcurrencyConflict" || !skipsForbidden);
};

/** A record that a row names, as it was found. */
type Found = Result.Result<ReadonlyArray<readonly [field: string, id: string]>, Importer.Fault>;

const encodeCells = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);

const isSecret = ({ fields }: Importer.Importer, name: string): boolean =>
  Array.some(fields, (field) => field.isSecret && field.name === name);

/** Whose the record of a cross-reference is. */
const scopeOf = ({ scope }: Importer.Importer, { companyId }: Job) =>
  Effect.map(Tenancy.currentTenant, (tenantId) =>
    ImportReference.ImportScopeId.make(scope === "company" ? companyId : tenantId),
  );

/** A row that came to nothing, and why. */
export const failed = (faults: ReadonlyArray<Importer.Fault>): Settled => ({
  outcome: "failed",
  faults,
  saved: Option.none(),
});

const notAMatch: Importer.Fault = {
  field: Option.none(),
  code: "imports.not-a-match",
  message: "It is to be joined to a record that it does not look like",
};

const likelyMatch = (
  { entity }: Importer.Importer,
  matches: Array.NonEmptyReadonlyArray<string>,
): Importer.Fault => ({
  field: Option.none(),
  code: "imports.likely-match",
  message: `It may be a ${entity} that is here already: choose whether to join it, add it or skip it`,
  matches,
});

/** What came of a row, unless what it failed with stops the pass. */
const told = (
  importer: Importer.Importer,
  row: ImportPlan.Row,
  pass: Pass,
  doing: Effect.Effect<Omit<Settled, "faults">, BizError.BizError | Refused, Importer.PerRow>,
): Effect.Effect<Settled, Stop, Importer.PerRow> =>
  doing.pipe(
    Effect.map((settled): Settled => ({ ...settled, faults: [] })),
    Effect.catchTag("Refused", ({ faults }) => Effect.succeed(failed(faults))),
    Effect.matchEffect({
      onSuccess: Effect.succeed,
      onFailure: (error) =>
        isStop(error) && stops(error, pass)
          ? Effect.fail(error)
          : Effect.succeed(failed(Importer.faultsOf(error))),
    }),
    Effect.map((settled) => ({
      ...settled,
      faults: Array.map(settled.faults, ImportPlan.located(importer, row)),
    })),
  );

/** Checks and saves the rows of an importer. */
export const rows = Effect.fnUntraced(function* () {
  const { references, choices } = yield* ImportsStores;
  const importers = yield* Importer.Importers;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const ids = yield* Id.IdGenerator;
  const digest = yield* Digest.Digest;
  const encoder = new TextEncoder();

  /** The digest of what a row says, whatever the order of its columns, but for secrets: a short one is soon guessed. */
  const digestOf = (importer: Importer.Importer, cells: Importer.Cells) =>
    digest.digestHex(
      Digest.sha256,
      encoder.encode(
        encodeCells(
          Array.sort(
            Record.toEntries(Record.filter(cells, (_, field) => !isSecret(importer, field))),
            Order.mapInput(Order.String, ([field]: readonly [string, string]) => field),
          ),
        ),
      ),
    );

  /** What was saved of a record of the job's source, if it was. */
  const savedAs = Effect.fnUntraced(function* (importer: Importer.Importer, job: Job, key: string) {
    const scopeId = yield* scopeOf(importer, job);
    const { items } = yield* references
      .find(
        { eq: { scopeId, importer: importer.name, source: job.source, key }, archived: "include" },
        { limit: 1 },
      )
      .pipe(Effect.catchTag("ValidationError", Effect.die));

    return Array.head(items);
  });

  /** The id of a record that a row names: nothing where the file has it and it is yet to be saved. */
  const resolve =
    (job: Job, isDry: boolean) =>
    (reference: ImportPlan.Reference): Effect.Effect<Found, BizError.BizError, Importer.PerRow> =>
      Effect.gen(function* () {
        const found = yield* Effect.result(importers.get(reference.importer));
        if (Result.isFailure(found)) {
          return Result.fail({
            field: Option.some(reference.field),
            code: found.failure.code,
            message: `There is nothing here that brings in ${reference.importer}`,
          });
        }
        const importer = found.success;
        const saved = yield* savedAs(importer, job, reference.key);

        if (Option.isSome(saved)) {
          return Result.succeed([[reference.field, saved.value.entityId]]);
        }
        return isDry && reference.isInFile
          ? Result.succeed([])
          : Result.fail({
              field: Option.some(reference.field),
              code: "imports.unknown-reference",
              message: `No record of ${importer.name} was brought in by this from the same source`,
            });
      });

  /** The ids of the records that a row names, or nothing where one of them is yet to be saved. */
  const resolved = Effect.fnUntraced(function* (job: Job, row: ImportPlan.Row, isDry: boolean) {
    const found = yield* Effect.forEach(row.references, resolve(job, isDry), { concurrency: 1 });
    const [pairs, faults] = Array.partition(found, identity);
    if (Array.isReadonlyArrayNonEmpty(faults)) return yield* new Refused({ faults });

    const given = Array.flatten(pairs);
    return given.length === row.references.length
      ? Option.some(Record.fromEntries(given))
      : Option.none();
  });

  /** Keeps what a row was saved as. */
  const keep = Effect.fnUntraced(function* (
    importer: Importer.Importer,
    job: Job,
    row: ImportPlan.Row,
    entityId: string,
  ) {
    const id = yield* Effect.provideService(
      Id.generate(ImportReference.ImportReferenceId),
      Id.IdGenerator,
      ids,
    );
    yield* references
      .insert(
        new ReferenceRow({
          id,
          scopeId: yield* scopeOf(importer, job),
          importer: importer.name,
          source: job.source,
          key: row.key,
          entityKind: importer.entity,
          entityId,
          digest: yield* digestOf(importer, row.cells),
          audit: yield* Audit.created,
        }),
      )
      .pipe(Effect.catchTag("AlreadyExists", Effect.die));
  });

  /** What was chosen for a row that may be a record which is here already. */
  const chosen = Effect.fnUntraced(function* (job: Job, { line }: ImportPlan.Row) {
    const { items } = yield* choices
      .find({ eq: { importJobId: job.id, line } }, { limit: 1 })
      .pipe(Effect.catchTag("ValidationError", Effect.die));

    return Option.map(Array.head(items), ({ choice }) => choice);
  });

  /** Whether the job's source knows a record already, by another key: it tells the two apart itself. */
  const isKnown = (importer: Importer.Importer, job: Job) => (entityId: string) =>
    Effect.gen(function* () {
      const scopeId = yield* scopeOf(importer, job);
      const { items } = yield* references
        .find(
          { eq: { scopeId, importer: importer.name, source: job.source, entityId } },
          { limit: 1 },
        )
        .pipe(Effect.catchTag("ValidationError", Effect.die));

      return Array.isReadonlyArrayNonEmpty(items);
    });

  /** What a new row is to be saved as, where it may be a record that is here already. */
  const matched = Effect.fnUntraced(function* (
    importer: Importer.Importer,
    job: Job,
    row: ImportPlan.Row,
    matches: Effect.Effect<ReadonlyArray<string>, BizError.BizError, Importer.PerRow>,
  ) {
    if (!importer.canMatch) return ImportJob.Choice.make({ _tag: "Add" });
    const choice = yield* chosen(job, row);
    if (Option.isSome(choice)) {
      const { value } = choice;
      return Predicate.isTagged(value, "Join") && !Array.contains(yield* matches, value.entityId)
        ? yield* new Refused({ faults: [notAMatch] })
        : value;
    }
    const unknown = yield* Effect.filter(
      yield* matches,
      (id) => Effect.map(isKnown(importer, job)(id), (known) => !known),
      { concurrency: 1 },
    );

    return Array.isReadonlyArrayNonEmpty(unknown)
      ? yield* new Refused({ faults: [likelyMatch(importer, unknown)] })
      : ImportJob.Choice.make({ _tag: "Add" });
  });

  /** What is to be done with a row: no call where it is left, or names one that is yet to be saved. */
  const examine = Effect.fnUntraced(function* (
    importer: Importer.Importer,
    job: Job,
    row: ImportPlan.Row,
    isDry: boolean,
  ) {
    const reading = yield* Effect.fromResult(row.reading).pipe(
      Effect.mapError((faults) => new Refused({ faults })),
    );
    const before = yield* savedAs(importer, job, row.key);
    const current = yield* digestOf(importer, row.cells);
    // Nobody can tell whether a secret is what it was.
    const isTold = !Array.some(Record.keys(row.cells), (field) => isSecret(importer, field));
    const changes = importer.canUpdate && job.onChange === "update";
    const left = { outcome: "skipped", call: Option.none() } as const;
    if (Option.exists(before, ({ digest: last }) => !changes || (isTold && last === current))) {
      return left;
    }
    const resolvedIds = yield* resolved(job, row, isDry);
    if (Option.isNone(resolvedIds)) {
      return {
        outcome: Option.isSome(before) ? "updated" : "created",
        call: Option.none(),
      } as const;
    }
    const named = resolvedIds.value;
    const choice = Option.isSome(before)
      ? ImportJob.Choice.make({ _tag: "Join", entityId: before.value.entityId })
      : yield* matched(importer, job, row, reading.match(named));
    if (Predicate.isTagged(choice, "Skip")) return left;
    // The record that it is already, if it is one.
    const target = Predicate.isTagged(choice, "Join")
      ? Option.some(choice.entityId)
      : Option.none();
    const outcome = Option.match(target, {
      onNone: () => "created" as const,
      onSome: () => (changes ? ("updated" as const) : ("skipped" as const)),
    });

    return {
      outcome,
      call: Option.some({
        before,
        target,
        current,
        create: reading.create(named),
        check: Option.map(reading.check, (check) => check(named)),
        update: Option.filter(target, () => changes).pipe(
          Option.map((id) => Effect.as(reading.update(id, named), id)),
        ),
      }),
    } as const;
  });

  /** Calls the importer, unless there is nothing to change. */
  const attempt = Effect.fnUntraced(function* (
    importer: Importer.Importer,
    job: Job,
    row: ImportPlan.Row,
    { isDry, saved: savedBefore = Option.none() }: Pass,
  ) {
    const { outcome, call } = yield* examine(importer, job, row, isDry);
    if (Option.isNone(call)) return { outcome, saved: savedBefore };
    const { before, target, current, create, update, check } = call.value;

    const entityId = Option.getOrElse(
      Option.firstSomeOf([
        Option.map(savedBefore, Effect.succeed),
        update,
        Option.map(target, Effect.succeed),
      ]),
      () => create,
    );
    const save = Option.match(before, {
      onNone: () => Effect.flatMap(entityId, (id) => keep(importer, job, row, id)),
      onSome: (saved) =>
        Effect.andThen(
          entityId,
          references
            .update(new ReferenceRow(patched(saved, { digest: current })))
            .pipe(Effect.catchTags({ InvalidTransition: Effect.die })),
        ),
    });
    yield* isDry
      ? Option.getOrElse(check, () =>
          UnitOfWork.within(unitOfWork, Effect.andThen(save, Effect.fail(new Undone()))).pipe(
            Effect.catchTag("Undone", () => Effect.void),
          ),
        )
      : UnitOfWork.within(unitOfWork, save);

    return { outcome, saved: savedBefore };
  });

  return {
    /**
     * Checks or saves a row in the open unit of work, and says what came of
     * it. Nothing that a failed row stored is kept.
     */
    settle: (importer: Importer.Importer, job: Job, row: ImportPlan.Row, pass: Pass) =>
      told(importer, row, pass, attempt(importer, job, row, pass)),
    /**
     * Saves a row in the commits that its importer makes by itself, if it
     * makes any for such a row. `settle` then keeps what it was saved as.
     */
    saveApart: (importer: Importer.Importer, job: Job, row: ImportPlan.Row, pass: Pass) =>
      told(
        importer,
        row,
        pass,
        Effect.gen(function* () {
          const { outcome, call } = yield* examine(importer, job, row, pass.isDry);
          const saving = Option.flatMap(call, ({ target, update, create }) =>
            Option.isNone(target) && Option.contains(importer.ownCommits, "all")
              ? Option.some(create)
              : update,
          );

          return { outcome, saved: yield* Effect.transposeOption(saving) };
        }),
      ),
  };
});
