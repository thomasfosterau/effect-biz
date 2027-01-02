/**
 * Which dimensions the lines of a document get, where each came from, and
 * what is wrong with them.
 *
 * {@link resolve} is pure: `./LineDimensions` reads what it needs.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DimensionSet from "../DimensionSet.js";
import * as EntityRef from "../EntityRef.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Defaults from "./Defaults.js";
import * as Dimension from "./Dimension.js";
import * as DimensionValue from "./DimensionValue.js";
import { violation } from "./internal/rules.js";
import * as Settings from "./Settings.js";

const Records = Schema.Array(EntityRef.EntityRef).check(Schema.isMaxLength(20));

/**
 * The records that a line or its document is about, by what each is to it.
 * Put the closest first: a variant, then its product, then its category.
 */
export const Sources = Schema.Struct({
  /** What is sold, bought or moved. */
  product: Schema.optionalKey(Records),
  /** The customer or supplier. */
  party: Schema.optionalKey(Records),
  /** Who it is for, or who wrote it. */
  employee: Schema.optionalKey(Records),
  /** Where it ships from or arrives. */
  warehouse: Schema.optionalKey(Records),
});

/** The records that a line or its document is about, by what each is to it. */
export type Sources = typeof Sources.Type;

/** A document whose lines are to have dimensions. */
export const Request = Schema.Struct({
  /** What type of document it is, which says what its lines have to have. */
  documentType: NumberSequence.DocumentType,
  /** The document's day. */
  on: CalendarDate.CalendarDate,
  /** What the document says for all of its lines. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** The records that the whole document is about. */
  sources: Schema.optionalKey(Sources),
  /** Its lines. */
  lines: Schema.Array(
    Schema.Struct({
      /** What tells it from the others. */
      id: Schema.NonEmptyString,
      /** What the line itself says, which comes before anything else. */
      dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
      /** The records that the line is about, which come before those of the document. */
      sources: Schema.optionalKey(Sources),
    }),
  ).check(Schema.isMaxLength(1000)),
});

/** A document whose lines are to have dimensions. */
export type Request = typeof Request.Type;

/** What gave a line its value: the line or the document itself, a record's default, or the company's. */
export const Origin = Schema.Literals(["line", "document", ...Settings.Source.literals, "company"]);

/** What gave a line its value. */
export type Origin = typeof Origin.Type;

/** A value, and what gave it. */
export const Given = Schema.Struct({
  /** What gave it. */
  origin: Origin,
  /** The record whose default it is, when it is one's. */
  record: Schema.OptionFromNullOr(EntityRef.EntityRef),
  /** The value, as it was given. */
  valueId: DimensionSet.ValueId,
});

/** A value, and what gave it. */
export type Given = typeof Given.Type;

/** Why a line has the value it has. */
export const Explanation = Schema.Struct({
  /** The dimension's code. */
  dimension: DimensionSet.Code,
  /** The value that the line gets. */
  valueId: DimensionSet.ValueId,
  /** What gave it. Its value is another when that one has been replaced since. */
  from: Given,
  /** Defaults that came first, and were of no use on the document's day. */
  passedOver: Schema.Array(Given),
});

/** Why a line has the value it has. */
export type Explanation = typeof Explanation.Type;

/** Something wrong with the dimensions of a line. */
export const Problem = Schema.Struct({
  /** The line. */
  lineId: Schema.String,
  /** The code of the dimension that it is about. */
  dimension: Schema.String,
  /** What it is refused with: see {@link resolve}. */
  code: Schema.String,
  /** The same, in words. */
  reason: Schema.String,
});

/** Something wrong with the dimensions of a line. */
export type Problem = typeof Problem.Type;

/** The dimensions of a line, and why it has each. */
export const ResolvedLine = Schema.Struct({
  /** The line. */
  id: Schema.String,
  /** Its dimensions, for the line to keep: a `DimensionSet`, unless there are too many. */
  dimensions: Schema.Record(Schema.String, DimensionSet.ValueId),
  /** Why it has each, by the dimension's code. */
  explanations: Schema.Array(Explanation),
});

/** The dimensions of a line, and why it has each. */
export type ResolvedLine = typeof ResolvedLine.Type;

/** The dimensions of a document's lines. */
export const Resolution = Schema.Struct({
  /** Every line, in the order of the request. */
  lines: Schema.Array(ResolvedLine),
  /** All that is wrong with them. A draft may have some; what is posted may not. */
  problems: Schema.Array(Problem),
});

/** The dimensions of a document's lines. */
export type Resolution = typeof Resolution.Type;

/** What {@link resolve} goes by. */
export interface Rules {
  /** The tenant's dimensions, those that are archived too. */
  readonly dimensions: ReadonlyArray<Dimension.Dimension>;
  /** Every value that is named, with what each is part of and what takes its place. */
  readonly values: ReadonlyArray<DimensionValue.DimensionValue>;
  /** What the records that the request names give. */
  readonly defaults: ReadonlyArray<
    Pick<Defaults.Defaults, "entityKind" | "entityId" | "dimensions">
  >;
  /** What the company asks. */
  readonly settings: Pick<
    Settings.Settings,
    "precedence" | "defaults" | "required" | "combinations"
  >;
}

/** Every record that a request names. */
export const recordsIn = ({ sources, lines }: Request): ReadonlyArray<EntityRef.EntityRef> =>
  Array.dedupeWith(
    Array.flatMap([sources, ...Array.map(lines, (line) => line.sources)], (each = {}) =>
      Array.flatMap(Settings.Source.literals, (source) => each[source] ?? []),
    ),
    (one, other) => one.entityKind === other.entityKind && one.entityId === other.entityId,
  );

/** Every value that a request or what it is resolved by names. */
export const valuesIn = (
  { dimensions, lines }: Request,
  { defaults, settings }: Pick<Rules, "defaults" | "settings">,
): ReadonlyArray<DimensionSet.ValueId> =>
  Array.dedupe([
    ...Array.flatMap(
      [
        dimensions,
        ...Array.map(lines, (line) => line.dimensions),
        ...Array.map(defaults, (each) => each.dimensions),
      ],
      (set = {}) => Record.values(set),
    ),
    ...Settings.valuesIn(settings),
  ]);

const keyOf = ({ entityKind, entityId }: EntityRef.EntityRef) => `${entityKind}:${entityId}`;

/** What the rules come to, for looking things up. */
const indexed = (
  { dimensions, values, defaults, settings }: Rules,
  on: CalendarDate.CalendarDate,
) => {
  const byCode = HashMap.fromIterable(Array.map(dimensions, (each) => [each.code, each] as const));
  const byId = HashMap.fromIterable(Array.map(values, (each) => [each.id, each] as const));
  const byRecord = HashMap.fromIterable(
    Array.map(defaults, (each) => [keyOf(each), each.dimensions] as const),
  );
  /** A value, and all that it is part of: no more than there are, should it go round. */
  const within = (valueId: DimensionSet.ValueId): ReadonlyArray<DimensionSet.ValueId> =>
    Array.reduce(values, Array.of(valueId), (found) =>
      HashMap.get(byId, Array.lastNonEmpty(found)).pipe(
        Option.flatMap(({ parentId }) => parentId),
        Option.filter((parentId) => !Array.contains(found, parentId)),
        Option.match({ onNone: () => found, onSome: (parentId) => Array.append(found, parentId) }),
      ),
    );

  return {
    settings,
    dimension: (code: DimensionSet.Code) =>
      Option.filter(HashMap.get(byCode, code), (each) => Dimension.isUsableOn(each, on)),
    usable: Array.filter(dimensions, (each) => Dimension.isUsableOn(each, on)),
    /** Whether a value is one of the dimension's, and may be used. */
    isUsable: ({ id }: Dimension.Dimension, valueId: DimensionSet.ValueId) =>
      Option.exists(
        HashMap.get(byId, valueId),
        (value) => value.dimensionId === id && DimensionValue.isUsableOn(value, on),
      ),
    current: (valueId: DimensionSet.ValueId) => DimensionValue.currentOf(values, valueId, on),
    nameOf: (valueId: DimensionSet.ValueId) =>
      Option.match(HashMap.get(byId, valueId), {
        onNone: (): string => valueId,
        onSome: ({ code }) => code,
      }),
    /** What a record gives for a dimension. */
    given: (record: EntityRef.EntityRef, code: DimensionSet.Code) =>
      Option.flatMap(HashMap.get(byRecord, keyOf(record)), Record.get(code)),
    /** Whether a set has one of some values, or a value that is part of one. */
    has: (set: DimensionSet.DimensionSet, { dimension, valueIds }: Settings.Choice) =>
      Option.exists(Record.get(set, dimension), (valueId) =>
        Array.isArrayNonEmpty(Array.intersection(within(valueId), valueIds)),
      ),
  };
};

type Index = ReturnType<typeof indexed>;

type Line = Request["lines"][number];

/** The value of a dimension that every line with one has, when they all have the same. */
const agreedOn = ({ lines }: Request, code: DimensionSet.Code) => {
  const values = Array.dedupe(
    Array.getSomes(Array.map(lines, ({ dimensions = {} }) => Record.get(dimensions, code))),
  );
  return Option.filter(Array.head(values), () => values.length === 1);
};

/** What a line or its document says itself for a dimension. */
const statedFor = (request: Request, line: Line, { code, level }: Dimension.Dimension) => {
  const stated = (origin: "line" | "document", set: DimensionSet.DimensionSet = {}) =>
    Option.map(Record.get(set, code), (valueId): Given => ({
      origin,
      record: Option.none(),
      valueId,
    }));
  const document = stated("document", request.dimensions);
  return level === "document"
    ? Option.orElse(document, () =>
        Option.flatMap(agreedOn(request, code), (valueId) =>
          stated("document", { [code]: valueId }),
        ),
      )
    : Option.orElse(stated("line", line.dimensions), () => document);
};

/** The defaults for a dimension, in the order that the company takes them. */
const defaultsFor = (
  index: Index,
  request: Request,
  line: Line,
  { code, level }: Dimension.Dimension,
): ReadonlyArray<Given> => {
  // What is the same for a whole document is not taken from one of its lines.
  const about = level === "document" ? [request.sources] : [line.sources, request.sources];
  return [
    ...Array.flatMap(index.settings.precedence, (origin) =>
      Array.flatMap(about, (sources = {}) =>
        Array.getSomes(
          Array.map(sources[origin] ?? [], (record) =>
            Option.map(index.given(record, code), (valueId): Given => ({
              origin,
              record: Option.some(record),
              valueId,
            })),
          ),
        ),
      ),
    ),
    ...Option.toArray(
      Option.map(Record.get(index.settings.defaults, code), (valueId): Given => ({
        origin: "company",
        record: Option.none(),
        valueId,
      })),
    ),
  ];
};

/** What a line gets for a dimension, and why. */
const explain = (
  index: Index,
  request: Request,
  line: Line,
  dimension: Dimension.Dimension,
): Option.Option<Explanation> =>
  Option.orElse(
    Option.map(statedFor(request, line, dimension), (from): Explanation => ({
      dimension: dimension.code,
      valueId: from.valueId,
      from,
      passedOver: [],
    })),
    () => {
      const defaults = defaultsFor(index, request, line, dimension);
      const isUseful = ({ valueId }: Given) => index.isUsable(dimension, index.current(valueId));
      return Option.map(Array.findFirst(defaults, isUseful), (from) => ({
        dimension: dimension.code,
        valueId: index.current(from.valueId),
        from,
        passedOver: Array.takeWhile(defaults, (each) => !isUseful(each)),
      }));
    },
  );

/** What is wrong with what a line or its document says itself. */
const wrongIn = (
  index: Index,
  request: Request,
  line: Line,
): ReadonlyArray<Omit<Problem, "lineId">> => {
  const codes = Array.dedupe([
    ...Record.keys(line.dimensions ?? {}),
    ...Record.keys(request.dimensions ?? {}),
  ]);
  return Array.flatMap(codes, (code) =>
    Option.match(index.dimension(code), {
      onNone: () => [
        {
          dimension: code,
          code: "dimensions.unknown-dimension",
          reason: `There is no dimension ${code} on ${request.on}`,
        },
      ],
      onSome: (dimension) => {
        const stated = statedFor(request, line, dimension);
        const ofLine = Record.get(line.dimensions ?? {}, code);
        return [
          ...(dimension.level === "document" && Option.isSome(ofLine)
            ? Option.exists(stated, ({ valueId }) => Option.contains(ofLine, valueId))
              ? []
              : [
                  {
                    dimension: code,
                    code: "dimensions.same-for-document",
                    reason: `${dimension.name} is the same for the whole document`,
                  },
                ]
            : []),
          ...Option.match(stated, {
            onNone: () => [],
            onSome: ({ valueId }) =>
              index.isUsable(dimension, valueId)
                ? []
                : [
                    {
                      dimension: code,
                      code: "dimensions.value-not-usable",
                      reason: `${index.nameOf(valueId)} is no value of ${dimension.name} on ${request.on}`,
                    },
                  ],
          }),
        ];
      },
    }),
  );
};

/** What the company asks of a line and it does not have. */
const missingIn = (
  index: Index,
  { documentType }: Request,
  dimensions: DimensionSet.DimensionSet,
): ReadonlyArray<Omit<Problem, "lineId">> => [
  ...Array.map(Array.drop(Record.keys(dimensions), DimensionSet.maxDimensions), (dimension) => ({
    dimension,
    code: "dimensions.too-many",
    reason: `A line has ${DimensionSet.maxDimensions} dimensions at most`,
  })),
  ...Array.map(
    Array.filter(
      index.settings.required,
      ({ dimension, documentTypes }) =>
        (documentTypes === undefined || Array.contains(documentTypes, documentType)) &&
        // One that is not in use cannot be given.
        Option.isSome(index.dimension(dimension)) &&
        !Record.has(dimensions, dimension),
    ),
    ({ dimension }) => ({
      dimension,
      code: "dimensions.required",
      reason: `A line of ${documentType} needs a value of ${dimension}`,
    }),
  ),
  ...Array.map(
    Array.filter(
      index.settings.combinations,
      ({ when, needs }) => index.has(dimensions, when) && !index.has(dimensions, needs),
    ),
    ({ when, needs }) => ({
      dimension: needs.dimension,
      code: "dimensions.combination",
      reason: `What a line has for ${when.dimension} goes only with ${Array.join(
        Array.map(needs.valueIds, index.nameOf),
        " or ",
      )} for ${needs.dimension}`,
    }),
  ),
];

/**
 * The dimensions of a document's lines.
 *
 * What a line says comes first, then what its document says, then the
 * defaults of the records they are about in the company's own order of
 * precedence, and last the company's default. A default that has been
 * replaced gives what took its place, and one that is of no use on the
 * document's day is passed over.
 *
 * What a line or document says is never changed or left out, only found
 * wrong: `dimensions.unknown-dimension`, `dimensions.value-not-usable`, or
 * `dimensions.same-for-document` for a line with another value than the rest
 * of what a whole document shares. The company's own rules are `dimensions.required`
 * and `dimensions.combination`. A line has as many as a `DimensionSet` holds
 * (`dimensions.too-many`).
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
 * import * as Resolution from "@thomasfosterau/effect-biz/dimensions/Resolution";
 * import * as Settings from "@thomasfosterau/effect-biz/dimensions/Settings";
 *
 * const { lines, problems } = Resolution.resolve(
 *   {
 *     documentType: NumberSequence.DocumentType.make("sales.order"),
 *     on: CalendarDate.CalendarDate.make("2026-06-30"),
 *     lines: [{ id: "1" }],
 *   },
 *   { dimensions: [], values: [], defaults: [], settings: Settings.unset },
 * );
 * console.log(lines, problems); // [{ id: "1", dimensions: {}, explanations: [] }] []
 * ```
 */
export const resolve = (request: Request, rules: Rules): Resolution => {
  const index = indexed(rules, request.on);
  const resolved = Array.map(request.lines, (line) => {
    const explanations = Array.getSomes(
      Array.map(index.usable, (dimension) => explain(index, request, line, dimension)),
    );
    const dimensions: DimensionSet.DimensionSet = {
      ...Record.fromEntries(
        Array.map(explanations, ({ dimension, valueId }) => [dimension, valueId] as const),
      ),
      ...request.dimensions,
      ...line.dimensions,
    };
    const problems = [...wrongIn(index, request, line), ...missingIn(index, request, dimensions)];
    return {
      line: { id: line.id, dimensions, explanations },
      problems: Array.map(problems, (problem) => ({ lineId: line.id, ...problem })),
    };
  });
  return {
    lines: Array.map(resolved, ({ line }) => line),
    problems: Array.flatMap(resolved, ({ problems }) => problems),
  };
};

/** The lines of a resolution that nothing is wrong with, or else the first thing that is. */
export const accept = ({
  lines,
  problems,
}: Resolution): Result.Result<ReadonlyArray<ResolvedLine>, BizError.BusinessRuleViolation> =>
  Option.match(Array.head(problems), {
    onNone: () => Result.succeed(lines),
    onSome: ({ code, reason, lineId, dimension }) =>
      Result.fail(violation(code.replace(/^dimensions\./, ""), reason, { lineId, dimension })),
  });
