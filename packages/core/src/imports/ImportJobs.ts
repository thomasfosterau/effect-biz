/**
 * The service of imports, which a provider implements: it takes a file,
 * checks every row, and then saves them through the services of the modules
 * that they belong to.
 *
 * See {@link ImportJobs} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Importer from "./Importer.js";
import * as ImportJob from "./ImportJob.js";

const verbs = ["start", "read", "list", "check", "commit", "cancel"] as const;

/** What a caller may do with imports. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `ImportJob::"<id>"`, for the host's
 * `AuthorizationModel`. To check or commit takes the permissions of what the
 * rows are saved with too: an importer of departments asks for
 * `department:create`.
 */
export const actions: Authorization.Catalogue<"import-job", Verb> = Authorization.catalogue({
  resource: "import-job",
  entityType: ImportJob.ENTITY,
  verbs,
});

/** What going on with an import gives. */
type Changed = Effect.Effect<
  ImportJob.ImportJob,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** The import service's methods. */
export interface Service extends Pick<
  Crud<ImportJob.ImportJob, ImportJob.ImportJobId>,
  "get" | "find"
> {
  /** The importers that the host has. It takes `import-job:list`. */
  readonly importers: Effect.Effect<
    ReadonlyArray<Importer.Description>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext
  >;
  /**
   * Takes a file for the current company and stores it until the import is
   * over. Nothing is checked yet but that it can be read: a file that is no
   * CSV, has no rows, or lacks a column that is mapped or needed is a
   * `ValidationError`.
   */
  readonly start: (
    input: ImportJob.StartInput,
  ) => Effect.Effect<
    ImportJob.ImportJob,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * The dry run: goes on checking rows, each as if it were saved, and saves
   * nothing. Call it until the import is `"checked"`, then read its
   * `problems`. Called on one that is checked, it starts over, for when what
   * was wrong was not in the file.
   *
   * A row that names another row of the file is checked without the module's
   * own rules, as the other one is not saved yet.
   */
  readonly check: (id: ImportJob.ImportJobId, input?: ImportJob.BatchInput) => Changed;
  /**
   * Says what to do with rows that may be records which are here already: a
   * problem of theirs is `imports.likely-match`, and has the records' ids.
   * Nothing is joined to a record, or added beside one, until it is chosen.
   * The rows are then to be checked again, so call `check` next. It takes
   * `import-job:check`, and an importer that looks for matches
   * (`imports.no-matches`).
   */
  readonly choose: (id: ImportJob.ImportJobId, input: ImportJob.ChooseInput) => Changed;
  /**
   * Saves rows, each as the caller and with its cross-reference in one
   * commit. Call it until the import is `"completed"`: whatever stopped it,
   * it goes on from there, and no row is saved twice. An import that is not
   * checked is refused, and so is one with rows that failed, unless they are
   * to be skipped (`imports.rows-failed`).
   *
   * A row that the caller may not save stops it with `Forbidden`, and someone
   * who may can go on; with `skipFailed`, such a row fails like any other.
   * On one that is completed it does nothing.
   */
  readonly commit: (id: ImportJob.ImportJobId, input?: ImportJob.CommitInput) => Changed;
  /** Gives an import up and deletes its file. What it saved is kept. On one that was given up it does nothing. */
  readonly cancel: (id: ImportJob.ImportJobId) => Changed;
  /** One page of what was wrong in the latest pass, by line. It takes `import-job:read`. */
  readonly problems: (
    id: ImportJob.ImportJobId,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<ImportJob.Problem>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound | BizError.ValidationError,
    CallContext
  >;
}

/**
 * The {@link ImportJobs} service.
 *
 * @example
 * ```ts
 * import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
 *
 * console.log(ImportJobs.actions.action("commit")); // "import-job:commit"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ImportJobs extends Context.Service<ImportJobs, Service>()(
  "@effect-biz/imports/ImportJobs/ImportJobs",
) {}

/**
 * What a provider writes of {@link ImportJobs}. `check` and `commit` keep
 * the caller's permissions, as they call other modules' services.
 */
export type Implementation = Provider.Methods<Omit<Service, "check" | "commit">> &
  Pick<Service, "check" | "commit">;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      importers: Effect.andThen(authorize("list", "*"), provider.importers).pipe(
        Effect.withSpan("ImportJobs.importers"),
      ),
      start: Effect.fn("ImportJobs.start")(function* (raw) {
        const input = yield* validated(ImportJob.StartInput, raw);
        yield* authorize("start", "*");
        return yield* provider.start(input);
      }),
      check: Effect.fn("ImportJobs.check")(function* (id, raw = {}) {
        const input = yield* validated(ImportJob.BatchInput, raw);
        yield* authorize("check", id);
        return yield* provider.check(id, input);
      }),
      choose: Effect.fn("ImportJobs.choose")(function* (id, raw) {
        const input = yield* validated(ImportJob.ChooseInput, raw);
        yield* authorize("check", id);
        return yield* provider.choose(id, input);
      }),
      commit: Effect.fn("ImportJobs.commit")(function* (id, raw = {}) {
        const input = yield* validated(ImportJob.CommitInput, raw);
        yield* authorize("commit", id);
        return yield* provider.commit(id, input);
      }),
      cancel: Effect.fn("ImportJobs.cancel")(function* (id) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id);
      }),
      get: Effect.fn("ImportJobs.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("ImportJobs.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      problems: Effect.fn("ImportJobs.problems")(function* (id, request) {
        yield* authorize("read", id);
        return yield* provider.problems(id, request);
      }),
    };
  });
