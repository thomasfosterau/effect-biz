/**
 * What is to be done with a file, worked out from the file alone: its rows
 * as an importer reads them, in the order to save them in, and everything
 * that is wrong with each that can be told without asking a service. The
 * same file always gives the same plan, so an import can stop anywhere in it
 * and go on.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import { identity } from "effect/Function";
import * as Graph from "effect/Graph";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as BizError from "../BizError.js";
import * as Csv from "./Csv.js";
import type * as Importer from "./Importer.js";
import type * as ImportMapping from "./ImportMapping.js";
import * as ImportReference from "./ImportReference.js";
import { placeOf, slotOf } from "./internal/slots.js";

/** A record that a row names. */
export interface Reference {
  /** The field that names it. */
  readonly field: string;
  /** The importer that it is brought in by. */
  readonly importer: Importer.Name;
  /** What the source knows it by. */
  readonly key: string;
  /** Whether it is another row of the same file. */
  readonly isInFile: boolean;
}

/** One row, or all the rows of a record that takes several. */
export interface Row {
  /** The line of the file that it starts on. */
  readonly line: number;
  /** The line of the file that each of its rows starts on. */
  readonly lines: Array.NonEmptyReadonlyArray<number>;
  /** What the source knows it by. */
  readonly key: string;
  /**
   * What it says, by field: a change to it is a change to the row. What each
   * row of several says of its own line is by the line and the field, the
   * first being `"0.quantity"`, and so are the fields of its references.
   */
  readonly cells: Importer.Cells;
  /** The records that it names. */
  readonly references: ReadonlyArray<Reference>;
  /** The calls that save it, or what is wrong with it. */
  readonly reading: Result.Result<Importer.Reading, ReadonlyArray<Importer.Fault>>;
}

/** What is to be done with a file. */
export interface Plan {
  /** The header of the column that each field is read from. */
  readonly columns: ImportMapping.Columns;
  /** The rows, in the order to save them in: each after those it names. */
  readonly rows: ReadonlyArray<Row>;
}

/** What a plan is made from. */
export interface Source {
  /** The file. */
  readonly content: string;
  /** What is between its cells. */
  readonly delimiter: Csv.Delimiter;
  /** Which column each field is read from. Each is read from the column of its own name without it. */
  readonly columns: Option.Option<ImportMapping.Columns>;
}

type Checked<A> = Result.Result<A, BizError.ValidationError>;

const refused = (issues: ReadonlyArray<BizError.Issue>) => new BizError.ValidationError({ issues });

const issue = (path: ReadonlyArray<string>, message: string) =>
  new BizError.Issue({ path, message });

/** Refuses a mapping that names a field which the importer does not have. */
export const checkColumns = (
  importer: Importer.Importer,
  columns: ImportMapping.Columns,
): Checked<ImportMapping.Columns> => {
  const known = Array.map(importer.fields, ({ name }) => name);
  const unknown = Array.difference(Record.keys(columns), known);
  return Array.isReadonlyArrayNonEmpty(unknown)
    ? Result.fail(
        refused(
          Array.map(unknown, (field) =>
            issue(["columns", field], `The importer ${importer.name} has no such field`),
          ),
        ),
      )
    : Result.succeed(columns);
};

/** The place of each field's column, once every one that is mapped or needed is in the file, once. */
const locate = (
  importer: Importer.Importer,
  headers: ReadonlyArray<string>,
  given: Source["columns"],
): Checked<{
  readonly columns: ImportMapping.Columns;
  readonly places: Readonly<Record<string, number>>;
}> =>
  Result.flatMap(
    checkColumns(
      importer,
      Option.getOrElse(given, () =>
        Record.fromEntries(
          Array.getSomes(
            Array.map(importer.fields, ({ name }) =>
              Option.map(
                Array.findFirst(
                  headers,
                  (header) => String.toLowerCase(header) === String.toLowerCase(name),
                ),
                (header) => [name, header] as const,
              ),
            ),
          ),
        ),
      ),
    ),
    (columns) => {
      const unread = Array.filter(
        importer.fields,
        ({ name, isRequired }) => isRequired && !Record.has(columns, name),
      );
      const astray = Array.filterMap(Record.toEntries(columns), ([field, header]) => {
        const count = Array.countBy(headers, (each) => each === header);
        return count === 1
          ? Result.failVoid
          : Result.succeed(
              issue(
                ["columns", field],
                count === 0
                  ? "The file has no column of this name"
                  : "The file has more than one column of this name",
              ),
            );
      });
      const issues = [
        ...Array.map(unread, ({ name }) =>
          issue(["columns", name], "Every row needs this field, and no column is read for it"),
        ),
        ...astray,
      ];
      return Array.isReadonlyArrayNonEmpty(issues)
        ? Result.fail(refused(issues))
        : Result.succeed({
            columns,
            places: Record.map(columns, (header) => headers.indexOf(header)),
          });
    },
  );

const encodeKey = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const fault = (code: string, message: string, field: Option.Option<string> = Option.none()) => ({
  field,
  code: `imports.${code}`,
  message,
});

/** What the fields of a key say: one's words, or a list of several's. It is empty where none says anything. */
const keyOf = (fields: Array.NonEmptyReadonlyArray<string>, cells: Importer.Cells): string => {
  const words = Array.map(fields, (field) => Option.getOrElse(Record.get(cells, field), () => ""));
  if (!Array.some(words, String.isNonEmpty)) return "";
  return words.length === 1 ? words[0] : encodeKey(words);
};

/** The first line that says each thing, and then those that say it again, with the line that did first. */
const repeatsOf = <A>(
  rows: ReadonlyArray<A>,
  lineOf: (row: A) => number,
  said: (row: A) => Option.Option<string>,
): ReadonlyArray<Option.Option<number>> => {
  const [, repeats] = Array.mapAccum(rows, HashMap.empty<string, number>(), (seen, row) =>
    Option.match(said(row), {
      onNone: () => [seen, Option.none<number>()],
      onSome: (words) => {
        const before = HashMap.get(seen, words);
        return [Option.isSome(before) ? seen : HashMap.set(seen, words, lineOf(row)), before];
      },
    }),
  );
  return repeats;
};

/**
 * A fault of a row as its file has it: on the line that it is on, at a field
 * that the importer has, if at any.
 */
export const located =
  ({ fields }: Importer.Importer, { lines }: Pick<Row, "lines">) =>
  (found: Importer.Fault): Importer.Fault => {
    const place = Option.map(found.field, placeOf);
    const line = Option.flatMap(
      Option.flatMap(place, ({ index }) => index),
      (index) => Array.get(lines, index),
    );
    return {
      ...found,
      // A service names its own input's fields, which the row may not have.
      field: Option.filter(
        Option.map(place, ({ field }) => field),
        (field) => Array.some(fields, ({ name }) => name === field),
      ),
      ...Record.getSomes({ line }),
    };
  };

/** A row before it is known what the others say. */
interface Draft extends Omit<Row, "references"> {
  readonly faults: ReadonlyArray<Importer.Fault>;
}

/** A line of a file, with its cells by field. */
interface Written extends Csv.Line {
  readonly key: string;
  readonly said: Importer.Cells;
}

/** What is wrong with the rows of one record beside each other. */
const faultsBetween = (
  ofLine: HashSet.HashSet<string>,
  cells: Importer.Cells,
  rows: ReadonlyArray<Written>,
): ReadonlyArray<Importer.Fault> =>
  Array.flatMap(rows, ({ said }, index) => [
    ...(Array.some(Record.keys(said), (field) => HashSet.has(ofLine, field))
      ? []
      : [fault("no-line", "The row says nothing of a line", Option.some(slotOf(index, "")))]),
    ...Array.flatMap(Record.toEntries(said), ([field, value]) =>
      HashSet.has(ofLine, field) || cells[field] === value
        ? []
        : [
            fault(
              "header-differs",
              "An earlier row of the same record says otherwise",
              Option.some(slotOf(index, field)),
            ),
          ],
    ),
  ]);

const draft = (
  importer: Importer.Importer,
  headers: ReadonlyArray<string>,
  places: Readonly<Record<string, number>>,
  rows: Array.NonEmptyReadonlyArray<Written>,
): Draft => {
  const { number, key } = Array.headNonEmpty(rows);
  const ofLine = HashSet.fromIterable(
    Array.flatMap(importer.fields, ({ name, isOfLine }) => (isOfLine ? [name] : [])),
  );
  const isOfLine = (field: string) => HashSet.has(ofLine, field);
  const isDocument = HashSet.size(ofLine) > 0;
  const cells = {
    // The first row that says something of the record itself is believed.
    ...Array.reduceRight(rows, Record.empty<string, string>(), (all, { said }) => ({
      ...all,
      ...Record.filter(said, (_, field) => !isOfLine(field)),
    })),
    ...Record.fromEntries(
      Array.flatMap(rows, ({ said }, index) =>
        Array.flatMap(Record.toEntries(said), ([field, value]) =>
          isOfLine(field) ? [[slotOf(index, field), value] as const] : [],
        ),
      ),
    ),
  };
  const tooLong = Array.flatMap(rows, ({ cells: written }, index) =>
    Array.some(Array.drop(written, headers.length), String.isNonEmpty)
      ? [
          fault(
            "too-many-cells",
            "The row has more cells than there are columns",
            isDocument ? Option.some(slotOf(index, "")) : Option.none(),
          ),
        ]
      : [],
  );
  return {
    line: number,
    lines: Array.map(rows, (row) => row.number),
    key,
    cells,
    reading: importer.read(cells, Record.keys(places)),
    faults: [
      ...tooLong,
      ...(isDocument ? faultsBetween(ofLine, cells, rows) : []),
      ...(key === "" ? [fault("no-key", "Nothing says which record this is")] : []),
      ...(key.length > ImportReference.maxKeyLength
        ? [fault("long-key", "What says which record this is, is too long")]
        : []),
    ],
  };
};

/** The rows of each record, where a record may take several: those of one key, in the order of the first. */
const recordsOf = (
  importer: Importer.Importer,
  places: Readonly<Record<string, number>>,
  rows: ReadonlyArray<Csv.Line>,
): ReadonlyArray<Array.NonEmptyReadonlyArray<Written>> => {
  const written = Array.map(rows, (row): Written => {
    const said = Record.filter(
      Record.map(places, (place) => row.cells[place] ?? ""),
      String.isNonEmpty,
    );
    return { ...row, said, key: keyOf(importer.key, said) };
  });
  return Array.some(importer.fields, ({ isOfLine }) => isOfLine)
    ? Record.values(
        Array.groupBy(written, ({ key, number }) =>
          // A row that has no key is a record by itself, and refused.
          key === "" ? `line ${number}` : `key ${key}`,
        ),
      )
    : Array.map(written, (row) => [row]);
};

/** The rows of a file that name each other in a circle, by their places. */
const circlesOf = (
  named: ReadonlyArray<ReadonlyArray<number>>,
): ReadonlyArray<ReadonlyArray<number>> => {
  const graph = Graph.directed<number, null>((mutable) => {
    Array.forEach(named, (_, place) => Graph.addNode(mutable, place));
    Array.forEach(named, (others, place) =>
      Array.forEach(others, (other) => Graph.addEdge(mutable, place, other, null)),
    );
  });
  return Array.filter(
    Graph.stronglyConnectedComponents(graph),
    (circle) =>
      circle.length > 1 || Array.some(circle, (place) => Array.contains(named[place] ?? [], place)),
  );
};

/** The places of the rows that are yet to be put in order, and of those that are. */
interface Waiting {
  readonly waiting: ReadonlyArray<number>;
  readonly placed: HashSet.HashSet<number>;
}

/** The places of the rows, each after those that it names, and else as the file has them. */
const ordered = (
  named: ReadonlyArray<ReadonlyArray<number>>,
  circular: HashSet.HashSet<number>,
): ReadonlyArray<number> => {
  const waitsFor = Array.map(named, (others, place) =>
    HashSet.has(circular, place)
      ? []
      : Array.filter(others, (other) => !HashSet.has(circular, other)),
  );
  const start: Waiting = {
    waiting: Array.map(named, (_, place) => place),
    placed: HashSet.empty(),
  };
  return Array.flatten(
    Array.unfold(start, ({ waiting, placed }) => {
      const [next, later] = Array.partition(waiting, (place) =>
        Array.every(waitsFor[place] ?? [], (other) => HashSet.has(placed, other))
          ? Result.succeed(place)
          : Result.fail(place),
      );
      return Array.isReadonlyArrayEmpty(next)
        ? Option.none()
        : Option.some([
            next,
            { waiting: later, placed: HashSet.union(placed, HashSet.fromIterable(next)) },
          ] as const);
    }),
  );
};

/** The records that a row names, but for whether each is in the file. */
const referencesOf = (
  { fields }: Importer.Importer,
  cells: Importer.Cells,
): ReadonlyArray<Omit<Reference, "isInFile">> =>
  Array.flatMap(Record.toEntries(cells), ([slot, key]) =>
    Option.toArray(
      Option.map(
        Option.flatMap(
          Array.findFirst(fields, ({ name }) => name === placeOf(slot).field),
          ({ refersTo }) => refersTo,
        ),
        (importer) => ({ field: slot, importer, key }),
      ),
    ),
  );

/** The rows of a file, in order, with all that is wrong with each. */
const planned = (importer: Importer.Importer, drafts: ReadonlyArray<Draft>): ReadonlyArray<Row> => {
  const lineOf = ({ line }: Draft) => line;
  const places = HashMap.fromIterable(
    // The first row of a key is the one that others name.
    Array.reverse(Array.map(drafts, ({ key }, place) => [key, place] as const)),
  );
  const references = Array.map(drafts, ({ cells }) =>
    Array.map(referencesOf(importer, cells), (each): Reference => ({
      ...each,
      isInFile: each.importer === importer.name && HashMap.has(places, each.key),
    })),
  );
  const named = Array.map(references, (each) =>
    Array.getSomes(
      Array.map(each, ({ key, isInFile }) => (isInFile ? HashMap.get(places, key) : Option.none())),
    ),
  );
  const circles = circlesOf(named);
  const circleOf = HashMap.fromIterable(
    Array.flatMap(circles, (circle) => Array.map(circle, (place) => [place, circle] as const)),
  );
  const sameKey = repeatsOf(drafts, lineOf, ({ key }) =>
    Option.liftPredicate(key, String.isNonEmpty),
  );
  const sameField = Array.map(importer.unique, (field) => ({
    field,
    repeats: repeatsOf(drafts, lineOf, ({ cells }) =>
      Option.map(Record.get(cells, field), String.toLowerCase),
    ),
  }));

  const faultsAt = (place: number): ReadonlyArray<Importer.Fault> => {
    const repeated = (repeats: ReadonlyArray<Option.Option<number>>) =>
      Option.flatten(Array.get(repeats, place));
    const again = repeated(sameKey);
    return [
      ...Option.toArray(
        Option.map(again, (line) =>
          fault("repeated-record", `Line ${line} is the same record`, Option.some(importer.key[0])),
        ),
      ),
      // A record that is there twice says everything twice.
      ...(Option.isSome(again)
        ? []
        : Array.getSomes(
            Array.map(sameField, ({ field, repeats }) =>
              Option.map(repeated(repeats), (line) =>
                fault("repeated-value", `Line ${line} has the same`, Option.some(field)),
              ),
            ),
          )),
      ...Option.toArray(
        Option.map(HashMap.get(circleOf, place), (circle) => {
          const lines = Array.sort(
            Array.getSomes(
              Array.map(circle, (each) => Option.map(Array.get(drafts, each), lineOf)),
            ),
            Order.Number,
          );
          return fault(
            "circular-reference",
            lines.length === 1
              ? "The row names itself"
              : `The rows on lines ${lines.join(", ")} name each other in a circle`,
          );
        }),
      ),
    ];
  };

  return Array.getSomes(
    Array.map(ordered(named, HashSet.fromIterable(HashMap.keys(circleOf))), (place) =>
      Option.map(Array.get(drafts, place), ({ line, lines, key, cells, reading, faults }): Row => {
        const all = Array.map(
          [
            ...faults,
            ...Result.match(reading, { onFailure: identity, onSuccess: () => [] }),
            ...faultsAt(place),
          ],
          located(importer, { lines }),
        );
        return {
          line,
          lines,
          key,
          cells,
          references: references[place] ?? [],
          reading: Array.isReadonlyArrayNonEmpty(all) ? Result.fail(all) : reading,
        };
      }),
    ),
  );
};

/**
 * Works out what is to be done with a file. It is a `ValidationError` where
 * the file as a whole is no good: it is no CSV, has no rows, or lacks a
 * column. What is wrong with a row is in the row.
 *
 * @example
 * ```ts
 * import { Effect, Option, Result, Schema } from "effect";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 * import * as ImportPlan from "@thomasfosterau/effect-biz/imports/ImportPlan";
 *
 * const places = Importer.make({
 *   name: "example.places",
 *   entity: "Place",
 *   id: Schema.NonEmptyString,
 *   scope: "tenant",
 *   row: Schema.Struct({ code: Schema.String, within: Schema.optionalKey(Schema.String) }),
 *   key: ["code"],
 *   references: Schema.Struct({ within: Importer.reference("example.places", Schema.NonEmptyString) }),
 *   create: ({ code }) => Effect.succeed(code), // call your own service
 * });
 *
 * const program = Effect.map(places, (importer) =>
 *   ImportPlan.make(importer, {
 *     content: "code,within\nShelf,Room\nRoom,\n",
 *     delimiter: ",",
 *     columns: Option.none(),
 *   }),
 * );
 * const plan = Result.getOrThrow(Effect.runSync(program));
 * console.log(plan.rows.map(({ key }) => key)); // ["Room", "Shelf"]
 * ```
 */
export const make = (importer: Importer.Importer, source: Source): Checked<Plan> =>
  Result.flatMap(Csv.parse(source.content, source.delimiter), (lines) => {
    const [header, ...rows] = lines;
    if (header === undefined || Array.isReadonlyArrayEmpty(rows)) {
      return Result.fail(
        BizError.invalid(["content"], "The file needs a line that names its columns, and a row"),
      );
    }
    return Result.map(
      locate(importer, header.cells, source.columns),
      ({ columns, places }): Plan => ({
        columns,
        rows: planned(
          importer,
          Array.map(recordsOf(importer, places, rows), (each) =>
            draft(importer, header.cells, places, each),
          ),
        ),
      }),
    );
  });
