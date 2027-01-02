/**
 * What brings one kind of record in from a file: the schema of a row, what
 * the row was known by where it came from, and the calls of a module's own
 * service that save it, so that the module's rules and permissions hold.
 *
 * Each module declares its importers with {@link make}, and a host gives the
 * ones it wants to {@link layer}.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as String from "effect/String";
import type * as Actor from "../Actor.js";
import * as BizError from "../BizError.js";
import type * as Encryption from "../Encryption.js";
import type * as Tenancy from "../Tenancy.js";

/** What an importer is known by, in a job and in the references it leaves: `"hr.departments"`. */
export const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100));

/** What an importer is known by. */
export type Name = typeof Name.Type;

/** What each row is saved under: who asks, and for which company. */
export type PerRow =
  | Tenancy.TenantContext
  | Tenancy.CompanyContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** The cells of a row, by the names of an importer's fields, without the empty ones. */
export type Cells = Readonly<Record<string, string>>;

/** Something wrong with a row. It never holds what the file says. */
export interface Fault {
  /** The field it is about, if it is about one. */
  readonly field: Option.Option<string>;
  /** What kind of thing it is: `"imports.invalid-value"`, or the code of the rule that was broken. */
  readonly code: string;
  /** What is wrong. */
  readonly message: string;
  /** Our ids of the records that the row may be, the likeliest first, if that is what is wrong. */
  readonly matches?: Array.NonEmptyReadonlyArray<string>;
}

/** A row that was read, and the calls that save it. Each takes the ids its references came to, by field. */
export interface Reading {
  /** Saves it as a new record, and gives its id. */
  readonly create: (ids: Cells) => Effect.Effect<string, BizError.BizError, PerRow>;
  /** Changes the record it was saved as before. */
  readonly update: (id: string, ids: Cells) => Effect.Effect<void, BizError.BizError, PerRow>;
  /** Checks it without saving, where undoing `create` would not be enough. */
  readonly check: Option.Option<(ids: Cells) => Effect.Effect<void, BizError.BizError, PerRow>>;
  /** Finds the records that it may be already, the likeliest first. */
  readonly match: (ids: Cells) => Effect.Effect<ReadonlyArray<string>, BizError.BizError, PerRow>;
}

/** A field of an importer's row. */
export const Field = Schema.Struct({
  /** What it is called, in a mapping and in a fault. */
  name: Schema.String,
  /** Whether every row has to have it. */
  isRequired: Schema.Boolean,
  /** The importer that brings in what it names, if it names a record. */
  refersTo: Schema.OptionFromNullOr(Name),
  /** Whether it is a secret, such as a tax number. */
  isSecret: Schema.Boolean,
});

/** A field of an importer's row. */
export type Field = typeof Field.Type;

/** An importer, as whoever maps a file to it sees it. */
export const Description = Schema.Struct({
  /** What it is known by. */
  name: Name,
  /** The kind of record it saves. */
  entity: Schema.String,
  /** Whether what it saves is a company's own, or is shared by all of a tenant's. */
  scope: Schema.Literals(["company", "tenant"]),
  /** The fields of a row. */
  fields: Schema.Array(Field),
  /** The fields that tell one record of the source from another, together. */
  key: Schema.NonEmptyArray(Schema.String),
  /** Whether it changes a record that it saved before. */
  canUpdate: Schema.Boolean,
  /** Whether it looks for records that a new row may be already, for a person to choose. */
  canMatch: Schema.Boolean,
});

/** An importer, as whoever maps a file to it sees it. */
export type Description = typeof Description.Type;

/**
 * Whose commits hold what an importer saves. Without any of its own, a record
 * commits with what the import keeps of its row.
 *
 * - `updates`: `update` calls several commands that change one record, which
 *   one commit can't hold.
 * - `all`: `create` does so too, or keeps something that no unit of work
 *   holds, such as a secret.
 */
export type OwnCommits = "updates" | "all";

/** The fields of a row that are secret, and what its file is encrypted with while it waits. */
export interface Secrets<Field extends string = string> {
  /** The fields. None may be in the importer's key, which is kept as it is. */
  readonly fields: Array.NonEmptyReadonlyArray<Field>;
  /** The host's encryption. */
  readonly encryption: Encryption.Encryption["Service"];
}

/** An importer, as a job uses it: {@link make} makes one. */
export interface Importer extends Description {
  /** The fields that no two rows of a file may have alike, whatever their case. */
  readonly unique: ReadonlyArray<string>;
  /** Which of its calls commit by themselves, before the import's own commit. */
  readonly ownCommits: Option.Option<OwnCommits>;
  /** The secrets in its rows, if there are any. */
  readonly secrets: Option.Option<Secrets>;
  /** Reads a row, or says all that is wrong with it. `columns` are the fields that the file has a column for. */
  readonly read: (
    cells: Cells,
    columns: ReadonlyArray<string>,
  ) => Result.Result<Reading, ReadonlyArray<Fault>>;
}

const REFERENCE = "@effect-biz/imports/Importer/reference";

/**
 * A reference to a record that another importer brings in, or this one:
 * the field holds what the source knows the record by, and the importer is
 * given our id of it, or `None` where the cell is empty.
 */
export const reference = <const K extends string>(importer: Name, id: Schema.Codec<K, string>) =>
  Schema.OptionFromOptionalKey(id).annotate({ [REFERENCE]: importer });

/** A {@link reference} that every row has: the importer is given the id itself. */
export const requiredReference = <const K extends string>(
  importer: Name,
  id: Schema.Codec<K, string>,
) => id.annotate({ [REFERENCE]: importer });

/** A cell that says yes or no: `yes`, `y`, `true` or `1`, or `no`, `n`, `false` or `0`, in any case. */
export const YesOrNo: Schema.Codec<boolean, string> = Schema.String.check(
  Schema.isPattern(/^(yes|y|true|1|no|n|false|0)$/i),
).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (cell: string) => /^(yes|y|true|1)$/i.test(cell),
      encode: (isYes: boolean): string => (isYes ? "yes" : "no"),
    }),
  ),
);

/** What a cell that says yes or no says. */
export type YesOrNo = typeof YesOrNo.Type;

/** A cell that holds several of something, with a semicolon between each: `customer; supplier`. */
export const several = <A>(item: Schema.Codec<A, string>): Schema.Codec<ReadonlyArray<A>, string> =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.Array(item),
      SchemaTransformation.transform({
        decode: (cell: string): ReadonlyArray<string> =>
          Array.dedupe(
            Array.filter(
              Array.map(cell.split(";"), (each) => each.trim()),
              String.isNonEmpty,
            ),
          ),
        encode: (items: ReadonlyArray<string>) => items.join(";"),
      }),
    ),
  );

/** The importer that a field's record is brought in by. */
const referred = (schema: Schema.Top): Option.Option<Name> =>
  Option.liftPredicate(SchemaAST.resolve(schema.ast)?.[REFERENCE], Predicate.isString);

/** A struct's fields. */
interface Fields {
  readonly fields: Readonly<Record<string, Schema.Top>>;
}

/** What the file has of a row's fields. */
export interface Columns<Field extends string> {
  /**
   * Whether the file has a column for a field. Where it has, an empty cell
   * says that there is nothing; where it has not, the file says nothing of it,
   * and what the record has should stay.
   */
  readonly has: (field: Field) => boolean;
}

/** What {@link make} takes. */
export interface Options<
  Row,
  Encoded extends { readonly [K in keyof Encoded]?: string },
  Ids,
  Id extends string,
  E extends BizError.BizError,
  R,
> {
  /** What it is known by, for good: references are kept under it. */
  readonly name: Name;
  /** The kind of record it saves, as its module names it. */
  readonly entity: string;
  /** The id of such a record. */
  readonly id: Schema.Codec<Id, string>;
  /** Whether what it saves is a company's own, or is shared by all of a tenant's. */
  readonly scope: Importer["scope"];
  /** A row: a field for each column it can have, each read from text. An empty cell is an absent one. */
  readonly row: Schema.Codec<Row, Encoded> & Fields;
  /** The fields that tell one record of the source from another, together. */
  readonly key: Array.NonEmptyReadonlyArray<keyof Encoded & string>;
  /** The fields that no two rows of a file may have alike, whatever their case. */
  readonly unique?: ReadonlyArray<keyof Encoded & string>;
  /** Those of the row's fields that name another record, each a {@link reference} or a {@link requiredReference}. */
  readonly references: Schema.Codec<Ids, { readonly [K in keyof Encoded]?: string }> & Fields;
  /** Saves a row as a new record, and gives its id. All it stores is stored in the current unit of work, without `ownCommits`. */
  readonly create: (row: Row, ids: Ids) => Effect.Effect<Id, E, R | PerRow>;
  /** Changes the record that a row was saved as before. Without it, such a row is skipped. */
  readonly update?: (
    id: Id,
    row: Row,
    ids: Ids,
    columns: Columns<keyof Encoded & string>,
  ) => Effect.Effect<unknown, BizError.BizError, R | PerRow>;
  /**
   * Says that some of its calls commit by themselves, before the import does.
   * An import that is stopped between the two runs them again, so each must
   * then come to the same: a `create` among them must give the same record.
   */
  readonly ownCommits?: OwnCommits;
  /**
   * Checks a row without saving it. A dry run otherwise calls `create` or
   * `update` and drops what it stored. An importer whose `ownCommits` are
   * `all` needs this, as nothing could drop that.
   */
  readonly check?: (row: Row, ids: Ids) => Effect.Effect<void, BizError.BizError, R | PerRow>;
  /**
   * Finds the records that a new row may be already, the likeliest first. A
   * row that has any is a problem until somebody says what to do with it:
   * `update` is called for one that is to be joined to a record.
   */
  readonly match?: (
    row: Row,
    ids: Ids,
  ) => Effect.Effect<ReadonlyArray<Id>, BizError.BizError, R | PerRow>;
  /**
   * The fields that are secret, if there are any. Nothing is kept of what they
   * say, so a row that has one is saved again each time it is brought in.
   */
  readonly secrets?: Secrets<keyof Encoded & string>;
}

/** What a dry run can go by: an importer whose every commit is its own has a `check`. */
type Checkable<Row, Ids, R> =
  | { readonly ownCommits?: "updates" }
  | {
      readonly ownCommits: "all";
      readonly check: (row: Row, ids: Ids) => Effect.Effect<void, BizError.BizError, R | PerRow>;
    };

/** The faults of a cell, or of a service's input, each at the field it is about. */
const invalid = ({ issues }: BizError.ValidationError): ReadonlyArray<Fault> =>
  Array.map(issues, ({ path, message }) => ({
    field: Option.filter(Array.head(path), Predicate.isString),
    code: "imports.invalid-value",
    message,
  }));

const whole = (code: string, message: string): ReadonlyArray<Fault> => [
  { field: Option.none(), code, message },
];

/** Why a service refused a row. An error's key and ids may be the file's own words, so they are left out. */
export const faultsOf = (error: BizError.BizError): ReadonlyArray<Fault> => {
  return Match.valueTags(error, {
    ValidationError: invalid,
    BusinessRuleViolation: ({ code, reason }) => whole(code, reason),
    NotFound: ({ entity }) => whole("imports.not-found", `There is no such ${entity}`),
    AlreadyExists: ({ entity }) =>
      whole("imports.already-exists", `There is such a ${entity} already`),
    InvalidTransition: ({ entity, from, command }) =>
      whole("imports.invalid-transition", `A ${entity} cannot ${command} from ${from}`),
    Forbidden: ({ action }) => whole("imports.forbidden", `It takes the permission ${action}`),
    ConcurrencyConflict: ({ entity }) =>
      whole("imports.conflict", `Another ${entity} is in its way, or keeps changing`),
    Unavailable: ({ service }) => whole("imports.unavailable", `${service} is unavailable`),
    Unsupported: ({ service, feature }) =>
      whole("imports.unsupported", `${service} does not support ${feature}`),
  });
};

const isRequired = (field: Schema.Top): boolean =>
  !SchemaAST.isOptional(SchemaAST.toEncoded(field.ast));

/**
 * An importer. The effect takes the services that its calls need, so make it
 * where those are provided, as {@link layer} does.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as Department from "@thomasfosterau/effect-biz/hr/Department";
 * import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 *
 * // Departments by their codes, without what each is part of.
 * const departments = Importer.make({
 *   name: "example.departments",
 *   entity: Department.ENTITY,
 *   id: Department.DepartmentId,
 *   scope: "company",
 *   row: Schema.Struct({ code: Department.Code, name: Schema.NonEmptyString }),
 *   key: ["code"],
 *   references: Schema.Struct({}), // none
 *   create: (row) =>
 *     Effect.map(
 *       Departments.Departments.use((service) => service.create(row)),
 *       ({ id }) => id,
 *     ),
 *   update: (id, { name }) =>
 *     Departments.Departments.use((service) => service.update(id, { name })),
 * });
 *
 * console.log(Effect.isEffect(departments)); // true: it needs `Departments`
 * ```
 */
export const make = <
  Row,
  Encoded extends { readonly [K in keyof Encoded]?: string },
  Ids,
  Id extends string,
  E extends BizError.BizError,
  R = never,
>(
  options: Options<Row, Encoded, Ids, Id, E, R> & Checkable<Row, Ids, R>,
): Effect.Effect<Importer, never, R> =>
  Effect.map(Effect.context<R>(), (services) => {
    const {
      name,
      entity,
      scope,
      row,
      key,
      unique = [],
      ownCommits,
      secrets,
      references,
      create,
      update,
      check,
      match,
    } = options;
    /** What a row is saved under is the caller's, and everything else what the importer was made with. */
    const provided = <A>(
      effect: Effect.Effect<A, BizError.BizError, R | PerRow>,
    ): Effect.Effect<A, BizError.BizError, PerRow> =>
      Effect.updateContext(effect, (caller: Context.Context<PerRow>) =>
        Context.merge(services, caller),
      );
    /** What is kept of a reference was an id of its kind, or the importers do not fit together. */
    const withIds = <A>(
      ids: Cells,
      call: (ids: Ids) => Effect.Effect<A, BizError.BizError, R | PerRow>,
    ) => provided(Effect.flatMap(Effect.orDie(decodeIds(ids)), call));
    const decodeRow = Schema.decodeUnknownResult(row, { errors: "all" });
    const decodeIds = Schema.decodeUnknownEffect(references);
    const idOf = Schema.decodeUnknownEffect(options.id);
    return {
      name,
      entity,
      scope,
      fields: Record.toEntries(row.fields).map(([field, schema]) => ({
        name: field,
        isRequired: isRequired(schema),
        refersTo: Option.flatMap(Record.get(references.fields, field), referred),
        isSecret: secrets !== undefined && Array.contains<string>(secrets.fields, field),
      })),
      key,
      unique,
      ownCommits: Option.fromUndefinedOr(ownCommits),
      secrets: Option.fromUndefinedOr(secrets),
      canUpdate: update !== undefined,
      canMatch: match !== undefined,
      read: (cells, columns) =>
        Result.mapBoth(decodeRow(cells), {
          onFailure: (error) =>
            Array.map(
              // A cell may break several checks of one schema; the first says enough.
              Array.dedupeWith(invalid(BizError.fromSchemaError(error)), (one, other) =>
                Equal.equals(one.field, other.field),
              ),
              (fault) =>
                Option.exists(fault.field, (field) => !Record.has(cells, field))
                  ? { ...fault, message: "There is nothing here, and it is needed" }
                  : fault,
            ),
          onSuccess: (decoded): Reading => ({
            create: (ids) => withIds(ids, (given) => create(decoded, given)),
            update: (id, ids) =>
              update === undefined
                ? Effect.void
                : withIds(ids, (given) =>
                    Effect.flatMap(Effect.orDie(idOf(id)), (known) =>
                      Effect.asVoid(
                        update(known, decoded, given, {
                          has: (field) => Array.contains<string>(columns, field),
                        }),
                      ),
                    ),
                  ),
            check: Option.map(
              Option.fromUndefinedOr(check),
              (checks) => (ids: Cells) => withIds(ids, (given) => checks(decoded, given)),
            ),
            match: (ids) =>
              match === undefined
                ? Effect.succeed([])
                : withIds(ids, (given) => match(decoded, given)),
          }),
        }),
    };
  });

/** The importers that a host has. */
export class Importers extends Context.Service<
  Importers,
  {
    /** All of them, by name. */
    readonly all: ReadonlyArray<Importer>;
    /** The one of this name. */
    readonly get: (name: Name) => Effect.Effect<Importer, BizError.BusinessRuleViolation>;
  }
>()("@effect-biz/imports/Importer/Importers") {}

/** A host's importers that do not fit together, which building the layer fails on. */
const unfit = (reason: string) =>
  new BizError.BusinessRuleViolation({ code: "imports.importers", reason });

/** What is wrong with importers, if anything is. */
const misfitOf = (all: ReadonlyArray<Importer>): Option.Option<string> => {
  const names = Array.map(all, ({ name }) => name);
  const missing = Array.findFirst(
    Array.flatMap(all, ({ fields }) =>
      Array.getSomes(Array.map(fields, ({ refersTo }) => refersTo)),
    ),
    (name) => !Array.contains(names, name),
  );
  const revealing = Array.findFirst(all, ({ key, secrets }) =>
    Option.exists(secrets, ({ fields }) =>
      Array.isReadonlyArrayNonEmpty(Array.intersection(key, fields)),
    ),
  );
  return Option.firstSomeOf([
    Array.dedupe(names).length < names.length
      ? Option.some("Two importers have one name")
      : Option.none(),
    Option.map(missing, (name) => `An importer refers to ${name}, which is not there`),
    Option.map(revealing, ({ name }) => `${name} has a secret in its key, which is kept`),
  ]);
};

/**
 * The importers that a host's jobs may use, each as {@link make} gives it.
 * Importers that do not fit together are defects when the layer is built: two
 * of one name, one that refers to an importer that is not there, or one with a
 * secret in its key.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 *
 * // It needs what the importers do: here, `Departments`.
 * const importers = Importer.layer(Effect.all([DepartmentImporter.departments]));
 *
 * console.log(Layer.isLayer(importers)); // true
 * ```
 */
export const layer = <R>(
  importers: Effect.Effect<ReadonlyArray<Importer>, never, R>,
): Layer.Layer<Importers, never, R> =>
  Layer.effect(
    Importers,
    Effect.gen(function* () {
      const all = yield* importers;
      const misfit = misfitOf(all);
      if (Option.isSome(misfit)) return yield* Effect.die(unfit(misfit.value));

      return {
        all: Array.sortWith(all, ({ name }) => name, Order.String),
        get: (name) =>
          Effect.fromOption(
            Array.findFirst(all, (each) => each.name === name),
            () =>
              new BizError.BusinessRuleViolation({
                code: "imports.unknown-importer",
                reason: "There is no such importer",
                details: Option.some({ importer: name }),
              }),
          ),
      };
    }),
  );
