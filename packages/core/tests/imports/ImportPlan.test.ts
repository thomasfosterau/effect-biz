import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Importer from "../../src/imports/Importer.ts";
import * as ImportPlan from "../../src/imports/ImportPlan.ts";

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
