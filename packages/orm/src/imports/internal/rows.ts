/** What comes of one row of a file: nothing here knows of the job that it is a row of. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import type * as ImportPlan from "@thomasfosterau/effect-biz/imports/ImportPlan";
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
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ImportsStores } from "./stores.js";
import { ReferenceRow } from "./tables.js";

/** What came of a row, and why where it failed. */
export interface Settled {
  readonly outcome: ImportJob.Outcome;
  readonly faults: ReadonlyArray<Importer.Fault>;
}

/** What of a job its rows are saved by. */
type Job = Pick<ImportJob.ImportJob, "companyId" | "source" | "onChange">;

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
  /** Whether the record was changed already, in commits before this one. */
  readonly isChanged?: boolean;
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

/** Whose the record of a cross-reference is. */
const scopeOf = ({ scope }: Importer.Importer, { companyId }: Job) =>
  Effect.map(Tenancy.currentTenant, (tenantId) =>
    ImportReference.ImportScopeId.make(scope === "company" ? companyId : tenantId),
  );

const failed = (faults: ReadonlyArray<Importer.Fault>): Settled => ({
  outcome: "failed",
  faults,
});

/** What came of a row, unless what it failed with stops the pass. */
const told = (
  { fields }: Importer.Importer,
  pass: Pass,
  doing: Effect.Effect<ImportJob.Outcome, BizError.BizError | Refused, Importer.PerRow>,
): Effect.Effect<Settled, Stop, Importer.PerRow> =>
  doing.pipe(
    Effect.map((outcome): Settled => ({ outcome, faults: [] })),
    Effect.catchTag("Refused", ({ faults }) => Effect.succeed(failed(faults))),
    Effect.matchEffect({
      onSuccess: Effect.succeed,
      onFailure: (error) =>
        isStop(error) && stops(error, pass)
          ? Effect.fail(error)
          : Effect.succeed(
              failed(
                Array.map(Importer.faultsOf(error), (fault) => ({
                  ...fault,
                  // A service names its own input's fields, which the row may not have.
                  field: Option.filter(fault.field, (field) =>
                    Array.some(fields, ({ name }) => name === field),
                  ),
                })),
              ),
            ),
    }),
  );

/** Checks and saves the rows of an importer. */
export const rows = Effect.fnUntraced(function* () {
  const { references } = yield* ImportsStores;
  const importers = yield* Importer.Importers;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const ids = yield* Id.IdGenerator;
  const digest = yield* Digest.Digest;
  const encoder = new TextEncoder();

  /** The digest of what a row says, whatever the order of its columns. */
  const digestOf = (cells: Importer.Cells) =>
    digest.digestHex(
      Digest.sha256,
      encoder.encode(
        encodeCells(
          Array.sort(
            Record.toEntries(cells),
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
        const importer = yield* importers.get(reference.importer);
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
          digest: yield* digestOf(row.cells),
          audit: yield* Audit.created,
        }),
      )
      .pipe(Effect.catchTag("AlreadyExists", Effect.die));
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
    const current = yield* digestOf(row.cells);
    const isLeft = Option.exists(
      before,
      (saved) => saved.digest === current || job.onChange === "skip" || !importer.canUpdate,
    );
    if (isLeft) return { outcome: "skipped", call: Option.none() } as const;

    return {
      outcome: Option.isSome(before) ? "updated" : "created",
      call: Option.map(yield* resolved(job, row, isDry), (named) => ({
        reading,
        before,
        current,
        named,
      })),
    } as const;
  });

  /** Calls the importer, unless there is nothing to change. */
  const attempt = Effect.fnUntraced(function* (
    importer: Importer.Importer,
    job: Job,
    row: ImportPlan.Row,
    { isDry, isChanged = false }: Pass,
  ) {
    const { outcome, call } = yield* examine(importer, job, row, isDry);
    if (Option.isNone(call)) return outcome;
    const { reading, before, current, named } = call.value;

    const save = Option.match(before, {
      onNone: () =>
        Effect.flatMap(reading.create(named), (entityId) => keep(importer, job, row, entityId)),
      onSome: (saved) =>
        Effect.andThen(
          isChanged ? Effect.void : reading.update(saved.entityId, named),
          references
            .update(new ReferenceRow(patched(saved, { digest: current })))
            .pipe(Effect.catchTags({ InvalidTransition: Effect.die })),
        ),
    });
    yield* isDry
      ? Option.match(reading.check, {
          onNone: () =>
            UnitOfWork.within(unitOfWork, Effect.andThen(save, Effect.fail(new Undone()))).pipe(
              Effect.catchTag("Undone", () => Effect.void),
            ),
          onSome: (check) => check(named),
        })
      : UnitOfWork.within(unitOfWork, save);

    return outcome;
  });

  return {
    /**
     * Checks or saves a row in the open unit of work, and says what came of
     * it. Nothing that a failed row stored is kept.
     */
    settle: (importer: Importer.Importer, job: Job, row: ImportPlan.Row, pass: Pass) =>
      told(importer, pass, attempt(importer, job, row, pass)),
    /**
     * Changes the record of a row that was saved before, in commits of its
     * own, where its importer needs several. `settle` then keeps that it did.
     */
    change: (importer: Importer.Importer, job: Job, row: ImportPlan.Row, pass: Pass) =>
      told(
        importer,
        pass,
        Effect.gen(function* () {
          const { outcome, call } = yield* examine(importer, job, row, pass.isDry);
          yield* Option.match(
            Option.flatMap(call, ({ reading, before, named }) =>
              Option.map(before, ({ entityId }) => reading.update(entityId, named)),
            ),
            { onNone: () => Effect.void, onSome: (update) => update },
          );

          return outcome;
        }),
      ),
  };
});
