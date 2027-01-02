/** Unit: which value a line gets, what gave it, and what is wrong with it. */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as DimensionSet from "../../src/DimensionSet.ts";
import * as Dimension from "../../src/dimensions/Dimension.ts";
import * as DimensionValue from "../../src/dimensions/DimensionValue.ts";
import * as Resolution from "../../src/dimensions/Resolution.ts";
import * as Settings from "../../src/dimensions/Settings.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";

const on = CalendarDate.CalendarDate.make("2026-07-01");
const documentType = NumberSequence.DocumentType.make("sales.order");

const audit = (isArchived: boolean) => ({
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  createdBy: "test",
  updatedAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "test",
  archivedAt: isArchived ? "2026-01-01T00:00:00.000Z" : null,
});

const idOf = (end: string) => `0190a6e4-1c2d-7abc-8def-${end.padStart(12, "0")}`;

interface Extra {
  readonly level?: Dimension.Level;
  readonly validTo?: string;
  readonly isArchived?: boolean;
  readonly parentId?: string;
  readonly replacedById?: string;
}

const dimensionOf = (code: string, end: string, { level = "line", ...extra }: Extra = {}) =>
  Schema.decodeSync(Dimension.Dimension)({
    id: idOf(end),
    code,
    name: code,
    level,
    validFrom: null,
    validTo: extra.validTo ?? null,
    audit: audit(extra.isArchived ?? false),
  });

const dimensions = [
  dimensionOf("centre", "d1"),
  dimensionOf("project", "d2"),
  dimensionOf("channel", "d3", { level: "document" }),
  dimensionOf("old", "d4", { validTo: "2026-06-30" }),
];

const valueOf = (code: string, dimension: string, end: string, extra: Extra = {}) =>
  Schema.decodeSync(DimensionValue.DimensionValue)({
    id: idOf(end),
    dimensionId: idOf(dimension),
    code,
    name: code,
    parentId: extra.parentId === undefined ? null : idOf(extra.parentId),
    validFrom: null,
    validTo: extra.validTo ?? null,
    replacedById: extra.replacedById === undefined ? null : idOf(extra.replacedById),
    audit: audit(extra.isArchived ?? false),
  });

const shop = valueOf("shop", "d1", "a1");
const plant = valueOf("plant", "d1", "a2");
const head = valueOf("head", "d1", "a3");
const field = valueOf("field", "d1", "a4");
const merged = valueOf("merged", "d1", "a5", { validTo: "2026-06-30", replacedById: "a1" });
const ended = valueOf("ended", "d1", "a6", { validTo: "2026-06-30" });
const closed = valueOf("closed", "d1", "a7", { isArchived: true });
const kiosk = valueOf("kiosk", "d1", "a8", { parentId: "a1" });
const tower = valueOf("tower", "d2", "b1");
const floor = valueOf("floor", "d2", "b2", { parentId: "b1" });
const web = valueOf("web", "d3", "c1");
const phone = valueOf("phone", "d3", "c2");

const values = [shop, plant, head, field, merged, ended, closed, kiosk, tower, floor, web, phone];

const nameOf = (valueId: string) =>
  Option.match(
    Array.findFirst(values, ({ id }) => id === valueId),
    { onNone: () => valueId, onSome: ({ code }) => code },
  );

const record = (entityId: string) => ({ entityKind: "Thing", entityId });

/** The defaults of records, each named for the value that it gives. */
const defaults = Array.map(values, ({ id, code, dimensionId }) => ({
  ...record(code),
  dimensions: Option.match(
    Array.findFirst(dimensions, (each) => each.id === dimensionId),
    { onNone: () => DimensionSet.empty, onSome: (each) => ({ [each.code]: id }) },
  ),
}));

type Line = Partial<Omit<Resolution.Request["lines"][number], "id">>;

const resolve = ({
  document = {},
  settings = {},
  lines = [{}],
}: {
  readonly document?: Line;
  readonly settings?: Partial<Resolution.Rules["settings"]>;
  readonly lines?: ReadonlyArray<Line>;
}) =>
  Resolution.resolve(
    {
      documentType,
      on,
      ...document,
      lines: Array.map(lines, (line, index) => ({ id: `${index + 1}`, ...line })),
    },
    { dimensions, values, defaults, settings: { ...Settings.unset, ...settings } },
  );

describe("the value of a line", () => {
  const everything = {
    line: { dimensions: { centre: shop.id } },
    document: { dimensions: { centre: plant.id } },
  };
  const product = { product: [record("shop")] };
  const party = { party: [record("plant")] };
  const employee = { employee: [record("head")] };
  const warehouse = { warehouse: [record("field")] };
  const all = { ...product, ...party, ...employee, ...warehouse };
  const company = { defaults: { centre: kiosk.id } };

  it.each<{
    readonly name: string;
    readonly given: Parameters<typeof resolve>[0];
    readonly gets: string;
    readonly from: Resolution.Origin;
    readonly passedOver?: ReadonlyArray<string>;
  }>([
    {
      name: "is its own, whatever else there is",
      given: {
        document: everything.document,
        lines: [{ ...everything.line, sources: all }],
        settings: company,
      },
      gets: "shop",
      from: "line",
    },
    {
      name: "is its document's before any default",
      given: { document: everything.document, lines: [{ sources: all }], settings: company },
      gets: "plant",
      from: "document",
    },
    {
      name: "is the product's first",
      given: { lines: [{ sources: all }] },
      gets: "shop",
      from: "product",
    },
    {
      name: "is the party's next",
      given: { lines: [{ sources: { ...party, ...employee, ...warehouse } }] },
      gets: "plant",
      from: "party",
    },
    {
      name: "is the employee's next",
      given: { lines: [{ sources: { ...employee, ...warehouse } }] },
      gets: "head",
      from: "employee",
    },
    {
      name: "is the warehouse's next",
      given: { lines: [{ sources: warehouse }], settings: company },
      gets: "field",
      from: "warehouse",
    },
    { name: "is the company's last", given: { settings: company }, gets: "kiosk", from: "company" },
    {
      name: "is taken in the company's own order",
      given: {
        lines: [{ sources: all }],
        settings: { precedence: ["warehouse", "product"] },
      },
      gets: "field",
      from: "warehouse",
    },
    {
      name: "is never from what the company leaves out",
      given: {
        lines: [{ sources: { ...party, ...warehouse } }],
        settings: { precedence: ["product", "warehouse"] },
      },
      gets: "field",
      from: "warehouse",
    },
    {
      name: "is from the line's own record before the document's",
      given: {
        document: { sources: { party: [record("head")] } },
        lines: [{ sources: party }],
      },
      gets: "plant",
      from: "party",
    },
    {
      name: "is from the document's record when the line has none",
      given: { document: { sources: party } },
      gets: "plant",
      from: "party",
    },
    {
      name: "is from the closest of several records",
      given: {
        lines: [{ sources: { product: [record("unheard-of"), record("head"), record("shop")] } }],
      },
      gets: "head",
      from: "product",
    },
    {
      name: "is what has taken the default's place",
      given: { lines: [{ sources: { product: [record("merged")] } }] },
      gets: "shop",
      from: "product",
    },
    {
      name: "passes over defaults that are of no use on the day",
      given: {
        lines: [{ sources: { product: [record("ended"), record("closed")], ...party } }],
      },
      gets: "plant",
      from: "party",
      passedOver: ["ended", "closed"],
    },
  ])("$name", ({ given, gets, from, passedOver = [] }) => {
    const { lines, problems } = resolve(given);
    expect(problems).toEqual([]);
    const [line] = lines;
    const explained = Array.findFirst(
      line?.explanations ?? [],
      ({ dimension }) => dimension === "centre",
    );
    expect(
      Option.map(explained, (each) => ({
        gets: nameOf(each.valueId),
        from: each.from.origin,
        passedOver: Array.map(each.passedOver, ({ valueId }) => nameOf(valueId)),
      })),
    ).toEqual(Option.some({ gets, from, passedOver }));
    expect(Option.some(line?.dimensions["centre"])).toEqual(
      Option.map(explained, ({ valueId }) => valueId),
    );
  });

  it("is the same for every line of a document, where the dimension is", () => {
    const sources = { party: [record("web")] };
    const { lines, problems } = resolve({
      document: { sources },
      // A line's own record has no say.
      lines: [{}, { sources: { party: [record("phone")] } }],
    });
    expect(Array.map(lines, (line) => line.dimensions)).toEqual([
      { channel: web.id },
      { channel: web.id },
    ]);
    expect(problems).toEqual([]);
  });

  it("is what the lines that have one agree on, where the document does not say", () => {
    const { lines, problems } = resolve({
      document: { sources: { party: [record("web")] } },
      lines: [{}, { dimensions: { channel: phone.id } }, { dimensions: { channel: phone.id } }],
    });
    expect(Array.map(lines, (line) => line.dimensions)).toEqual([
      { channel: phone.id },
      { channel: phone.id },
      { channel: phone.id },
    ]);
    expect(problems).toEqual([]);
  });
});

describe("what is wrong with a line", () => {
  const requiring = (requirement: Settings.Requirement) => ({
    settings: { required: [requirement] },
  });
  const towerInShops: Partial<Settings.Settings> = {
    combinations: [
      {
        when: { dimension: "project", valueIds: [tower.id] },
        needs: { dimension: "centre", valueIds: [shop.id, plant.id] },
      },
    ],
  };
  const line = (set: DimensionSet.DimensionSet) => ({ lines: [{ dimensions: set }] });
  const other = NumberSequence.DocumentType.make("bills.bill");

  it.each<{
    readonly name: string;
    readonly given: Parameters<typeof resolve>[0];
    readonly problems: ReadonlyArray<string>;
  }>([
    {
      name: "a dimension there is none of",
      given: line({ region: shop.id }),
      problems: ["unknown-dimension region"],
    },
    {
      name: "a dimension that has ended",
      given: line({ old: shop.id }),
      problems: ["unknown-dimension old"],
    },
    {
      name: "a value of another dimension",
      given: line({ centre: tower.id }),
      problems: ["value-not-usable centre"],
    },
    {
      name: "a value that has ended",
      given: line({ centre: ended.id }),
      problems: ["value-not-usable centre"],
    },
    {
      name: "a value that another has replaced, which is not swapped for it",
      given: line({ centre: merged.id }),
      problems: ["value-not-usable centre"],
    },
    {
      name: "an archived value",
      given: line({ centre: closed.id }),
      problems: ["value-not-usable centre"],
    },
    {
      name: "its own value of what the document shares",
      given: { ...line({ channel: phone.id }), document: { dimensions: { channel: web.id } } },
      problems: ["same-for-document channel"],
    },
    {
      name: "another value than the next line's of what the document shares",
      given: {
        lines: [{ dimensions: { channel: phone.id } }, { dimensions: { channel: web.id } }],
      },
      problems: ["same-for-document channel", "same-for-document channel"],
    },
    {
      name: "nothing, when it says what the document does",
      given: { ...line({ channel: web.id }), document: { dimensions: { channel: web.id } } },
      problems: [],
    },
    {
      name: "none of what every document needs",
      given: requiring({ dimension: "centre" }),
      problems: ["required centre"],
    },
    {
      name: "none of what its type of document needs",
      given: requiring({ dimension: "centre", documentTypes: [other, documentType] }),
      problems: ["required centre"],
    },
    {
      name: "nothing, when another type of document needs it",
      given: requiring({ dimension: "centre", documentTypes: [other] }),
      problems: [],
    },
    {
      name: "nothing, when what it needs has ended",
      given: requiring({ dimension: "old" }),
      problems: [],
    },
    {
      name: "nothing, when a default gives what it needs",
      given: {
        settings: { required: [{ dimension: "centre" }], defaults: { centre: shop.id } },
      },
      problems: [],
    },
    {
      name: "a value without the one it goes with",
      given: { ...line({ project: tower.id }), settings: towerInShops },
      problems: ["combination centre"],
    },
    {
      name: "a part of a value, with one that it does not go with",
      given: { ...line({ project: floor.id, centre: head.id }), settings: towerInShops },
      problems: ["combination centre"],
    },
    {
      name: "nothing, with a part of a value that it goes with",
      given: { ...line({ project: floor.id, centre: kiosk.id }), settings: towerInShops },
      problems: [],
    },
  ])("is $name", ({ given, problems: expected }) => {
    const resolution = resolve(given);
    expect(Array.map(resolution.problems, ({ code, dimension }) => `${code} ${dimension}`)).toEqual(
      Array.map(expected, (each) => `dimensions.${each}`),
    );
    const accepted = Resolution.accept(resolution);
    expect(Result.isSuccess(accepted)).toBe(Array.isReadonlyArrayEmpty(expected));
    // What it said itself is as it was.
    const stated = given.lines?.[0]?.dimensions ?? {};
    expect(
      Record.filter(resolution.lines[0]?.dimensions ?? {}, (_, code) => Record.has(stated, code)),
    ).toEqual(stated);
  });

  it("is found line by line, and the first refuses the document", () => {
    const resolution = resolve({
      ...requiring({ dimension: "centre" }),
      lines: [{ dimensions: { centre: shop.id } }, {}, {}],
    });
    expect(Array.map(resolution.problems, ({ lineId }) => lineId)).toEqual(["2", "3"]);
    const refusal = Result.getFailure(Resolution.accept(resolution));
    expect(Option.map(refusal, ({ code, details }) => [code, Option.getOrNull(details)])).toEqual(
      Option.some(["dimensions.required", { lineId: "2", dimension: "centre" }]),
    );
  });
});

describe("a company's settings", () => {
  const refusalOf = (input: Settings.ConfigureInput) =>
    Option.map(Result.getFailure(Settings.check(input, dimensions, values)), ({ code }) => code);

  it.each<[Settings.ConfigureInput, string]>([
    [{ required: [{ dimension: "region" }] }, "dimensions.unknown-dimension"],
    [{ defaults: { region: shop.id } }, "dimensions.unknown-dimension"],
    [{ defaults: { centre: tower.id } }, "dimensions.unknown-value"],
    [
      {
        combinations: [
          {
            when: { dimension: "centre", valueIds: [shop.id] },
            needs: { dimension: "project", valueIds: [tower.id, shop.id] },
          },
        ],
      },
      "dimensions.unknown-value",
    ],
  ])("%j are refused as %s", (input, code) => {
    expect(refusalOf(input)).toEqual(Option.some(code));
  });

  it("name the tenant's own dimensions and values", () => {
    expect(
      refusalOf({ required: [{ dimension: "project" }], defaults: { centre: shop.id } }),
    ).toEqual(Option.none());
  });
});
