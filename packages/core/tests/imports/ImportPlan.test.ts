import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as BizError from "../../src/BizError.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Importer from "../../src/imports/Importer.ts";
import * as ImportPlan from "../../src/imports/ImportPlan.ts";
import { as } from "../catalogue/fixtures.ts";

const people = Importer.make({
  name: "test.people",
  entity: "Person",
  id: Schema.String,
  scope: "company",
  row: Schema.Struct({
    number: Schema.String,
    email: Schema.optionalKey(Schema.String.check(Schema.isPattern(/@/))),
    kind: Schema.optionalKey(Schema.Literals(["staff", "guest"])),
    born: Schema.optionalKey(CalendarDate.CalendarDate),
    pay: Schema.optionalKey(Decimal.Decimal),
    manager: Schema.optionalKey(Schema.String),
  }),
  key: ["number"],
  unique: ["email"],
  references: Schema.Struct({ manager: Importer.reference("test.people", Schema.String) }),
  create: ({ number }) => Effect.succeed(number),
});

const planOf = (content: string, columns?: Readonly<Record<string, string>>) =>
  Effect.flatMap(people, (importer) =>
    Effect.fromResult(
      ImportPlan.make(importer, {
        content,
        delimiter: ",",
        columns: Option.fromUndefinedOr(columns),
      }),
    ),
  );

/** What is wrong, by line. */
const wrongIn = (content: string) =>
  Effect.map(planOf(content), ({ rows }) =>
    Array.flatMap(rows, ({ line, reading }) =>
      Result.match(reading, {
        onSuccess: () => [],
        onFailure: Array.map(({ field, code, message }) => ({
          at: [line, Option.getOrElse(field, () => "")],
          code,
          message,
        })),
      }),
    ),
  );

const issuesOf = (content: string, columns?: Readonly<Record<string, string>>) =>
  Effect.map(Effect.flip(planOf(content, columns)), ({ issues }) =>
    Array.map(issues, ({ path }) => path.join(".")),
  );

describe("make", () => {
  it.effect("puts each row after those that it names, and else keeps the file's order", () =>
    Effect.gen(function* () {
      const { rows } = yield* planOf("number,manager\n1,3\n2,\n3,4\n4,\n5,1\n6,elsewhere\n");
      expect(Array.map(rows, ({ key }) => key)).toEqual(["2", "4", "6", "3", "1", "5"]);
      expect(
        Array.map(rows, ({ references }) => references.map(({ isInFile }) => isInFile)),
      ).toEqual([[], [], [false], [true], [true], [true]]);
    }),
  );

  it.effect("names the lines of rows that name each other in a circle", () =>
    Effect.gen(function* () {
      const wrong = yield* wrongIn("number,manager\n1,2\n2,3\n3,1\n4,4\n5,1\n");
      expect(wrong).toHaveLength(4);
      expect(Array.map(wrong, ({ at, message }) => [at[0], message])).toEqual(
        expect.arrayContaining([
          [2, "The rows on lines 2, 3, 4 name each other in a circle"],
          [3, "The rows on lines 2, 3, 4 name each other in a circle"],
          [4, "The rows on lines 2, 3, 4 name each other in a circle"],
          [5, "The row names itself"],
        ]),
      );
    }),
  );

  it.effect("says all that is wrong with a row, and never what the row says", () =>
    Effect.gen(function* () {
      const wrong = yield* wrongIn(
        "number,email,kind,born,pay\n1,secret1,secret2,secret3,secret4,secret5\n,,,,1\n",
      );
      expect(Array.map(wrong, ({ at, code }) => [...at, code])).toEqual([
        [2, "", "imports.too-many-cells"],
        [2, "email", "imports.invalid-value"],
        [2, "kind", "imports.invalid-value"],
        [2, "born", "imports.invalid-value"],
        [2, "pay", "imports.invalid-value"],
        [3, "", "imports.no-key"],
        [3, "number", "imports.invalid-value"],
      ]);
      expect(Array.map(wrong, ({ message }) => message).join("\n")).not.toMatch(/secret/);
    }),
  );

  it.effect("refuses a record or a value that an earlier line has", () =>
    Effect.gen(function* () {
      const wrong = yield* wrongIn("number,email\n1,a@b\n2,A@B\n1,a@b\n3,\n4,\n");
      expect(wrong).toEqual([
        { at: [3, "email"], code: "imports.repeated-value", message: "Line 2 has the same" },
        {
          at: [4, "number"],
          code: "imports.repeated-record",
          message: "Line 2 is the same record",
        },
      ]);
      expect(yield* wrongIn(`number\n${"9".repeat(301)}\n`)).toMatchObject([
        { code: "imports.long-key" },
      ]);
    }),
  );

  it.effect("reads the columns that it is told to, and refuses a file without them", () =>
    Effect.gen(function* () {
      const plan = yield* planOf("No.,Number,Mail\n1,9,a@b\n", {
        number: "No.",
        email: "Mail",
      });
      expect(plan.rows[0]?.cells).toEqual({ number: "1", email: "a@b" });
      // By their own names, whatever the case, without a mapping.
      const own = yield* planOf("No.,NUMBER\n1,9\n");
      expect(own.columns).toEqual({ number: "NUMBER" });

      expect(yield* issuesOf("Mail,Mail\na@b,\n", { email: "Mail" })).toEqual([
        "columns.number",
        "columns.email",
      ]);
      expect(yield* issuesOf("number\n1\n", { number: "No.", age: "Age" })).toEqual([
        "columns.age",
      ]);
      expect(yield* issuesOf("number\n1\n", { number: "No." })).toEqual(["columns.number"]);
      expect(yield* issuesOf("number\n\n")).toEqual(["content"]);
    }),
  );
});

const orders = Importer.makeDocument({
  name: "test.orders",
  entity: "Order",
  id: Schema.String,
  scope: "company",
  row: Schema.Struct({
    number: Schema.String,
    customer: Schema.String,
    on: Schema.optionalKey(CalendarDate.CalendarDate),
  }),
  key: ["number"],
  references: Schema.Struct({
    customer: Importer.requiredReference("test.people", Schema.String),
  }),
  line: Schema.Struct({
    item: Schema.optionalKey(Schema.String),
    amount: Decimal.Decimal,
  }),
  lineReferences: Schema.Struct({ item: Importer.reference("test.items", Schema.String) }),
  columns: { productId: "item" },
  create: ({ number }, { customer }, lines) =>
    number === "REFUSED"
      ? Effect.fail(
          new BizError.ValidationError({
            issues: [
              new BizError.Issue({ path: ["lines", "1", "productId"], message: "It is gone" }),
              new BizError.Issue({ path: ["lines", "0", "other"], message: "No column" }),
              new BizError.Issue({ path: ["customer", "name"], message: "It is shut" }),
            ],
          }),
        )
      : Effect.succeed(
          Array.join(
            [
              number,
              customer,
              ...Array.map(lines, ({ row, ids }) =>
                Array.join(
                  [Option.getOrElse(ids.item, () => "nothing"), BigDecimal.format(row.amount)],
                  ":",
                ),
              ),
            ],
            " ",
          ),
        ),
});

/** The plan of a file of orders, and where each fault of a refused one is. */
const ordersOf = (content: string) =>
  Effect.gen(function* () {
    const importer = yield* orders;
    const { rows } = yield* Effect.fromResult(
      ImportPlan.make(importer, { content, delimiter: ",", columns: Option.none() }),
    );
    const at = (row: ImportPlan.Row, faults: ReadonlyArray<Importer.Fault>) =>
      Array.map(Array.map(faults, ImportPlan.located(importer, row)), ({ code, field, line }) =>
        Array.join([String(line ?? row.line), Option.getOrElse(field, () => "-"), code], " "),
      );

    return { rows, at };
  });

describe("a record of several rows", () => {
  it.effect("is made of the rows of one key, wherever they are, with what each line names", () =>
    Effect.gen(function* () {
      const { rows } = yield* ordersOf(
        "number,customer,on,item,amount\nA,Ana,2026-01-02,mug,1.5\nB,Lee,,,2\nA,,,plate,3\n",
      );
      expect(Array.map(rows, ({ key, lines }) => [key, lines])).toEqual([
        ["A", [2, 4]],
        ["B", [3]],
      ]);
      const [order] = rows;
      expect(order?.references).toEqual([
        { field: "customer", importer: "test.people", key: "Ana", isInFile: false },
        { field: "0.item", importer: "test.items", key: "mug", isInFile: false },
        { field: "1.item", importer: "test.items", key: "plate", isInFile: false },
      ]);
      const reading = yield* Effect.fromResult(
        Result.flatMap(
          Result.fromNullishOr(order, () => []),
          (row) => row.reading,
        ),
      );
      const saved = yield* as("ana")(
        reading.create({ customer: "id-ana", "0.item": "id-mug", "1.item": "id-plate" }),
      );
      expect(saved).toBe("A id-ana id-mug:1.5 id-plate:3");
    }),
  );

  it.effect("is refused whole, with each fault on the line that it is on", () =>
    Effect.gen(function* () {
      const { rows, at } = yield* ordersOf(
        "number,customer,item,amount\nA,Ana,mug,1\nA,Lee,plate,some\nA,Ana,,\n,Ana,mug,1\n",
      );
      expect(
        Array.map(rows, (row) =>
          Result.match(row.reading, {
            onFailure: (faults) => at(row, faults),
            onSuccess: () => [],
          }),
        ),
      ).toEqual([
        [
          "3 customer imports.header-differs",
          "4 - imports.no-line",
          "3 amount imports.invalid-value",
        ],
        ["5 - imports.no-key", "5 number imports.invalid-value"],
      ]);
    }),
  );

  it.effect("is told what its service refused at the row and the column of it", () =>
    Effect.gen(function* () {
      const { rows, at } = yield* ordersOf(
        "number,customer,item,amount\nREFUSED,Ana,mug,1\nREFUSED,Ana,plate,1\n",
      );
      const row = yield* Effect.fromOption(Array.head(rows));
      const reading = yield* Effect.fromResult(row.reading);
      const error = yield* Effect.flip(as("ana")(reading.create({ customer: "id-ana" })));
      expect(at(row, Importer.faultsOf(error))).toEqual([
        "3 item imports.invalid-value",
        "2 - imports.invalid-value",
        "2 customer imports.invalid-value",
      ]);
    }),
  );
});
