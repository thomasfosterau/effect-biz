/** Unit: what a redaction takes out of a value's JSON, by the shape of its schema. */
import { expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as PersonalData from "../src/PersonalData.ts";

const Email = Schema.String.pipe(PersonalData.annotate("contact"));

class Person extends Schema.Class<Person, { readonly brand: unique symbol }>("test/Person")({
  id: Schema.String,
  email: Email,
}) {}

interface Node {
  readonly email: string;
  readonly children: ReadonlyArray<Node>;
}
const Node = Schema.Struct({
  email: Email,
  children: Schema.Array(Schema.suspend((): Schema.Codec<Node> => Node)),
});

const email = "jane@example.com";

it.effect.each([
  {
    name: "a field that must be there is null",
    schema: Schema.Struct({ id: Schema.String, email: Email }),
    json: { id: "1", email },
    kept: { id: "1", email: null },
  },
  {
    name: "a field that may be absent is",
    schema: Schema.Struct({
      a: Schema.optionalKey(Email),
      b: Schema.optional(Email),
      c: Schema.OptionFromOptionalKey(Email),
    }),
    json: { a: email, b: email, c: email },
    kept: {},
  },
  {
    name: "an Option that is null or a value is null",
    schema: Schema.Struct({ email: Schema.OptionFromNullOr(Email) }),
    json: { email },
    kept: { email: null },
  },
  {
    name: "a class, a list, a record and a nullable keep the rest of what they hold",
    schema: Schema.Struct({
      all: Schema.Array(Person),
      one: Schema.NullOr(Person),
      by: Schema.Record(Schema.String, Person),
    }),
    json: { all: [{ id: "1", email }], one: { id: "2", email }, by: { x: { id: "3", email } } },
    kept: {
      all: [{ id: "1", email: null }],
      one: { id: "2", email: null },
      by: { x: { id: "3", email: null } },
    },
  },
  {
    name: "a tuple and a list of values lose those values",
    schema: Schema.Struct({
      pair: Schema.Tuple([Schema.String, Email]),
      list: Schema.Array(Email),
    }),
    json: { pair: ["1", email], list: [email] },
    kept: { pair: ["1", null], list: [null] },
  },
  {
    name: "a recursive schema is followed",
    schema: Node,
    json: { email, children: [{ email, children: [] }] },
    kept: { email: null, children: [{ email: null, children: [] }] },
  },
  {
    name: "keys that are personal go with their values",
    schema: Schema.Struct({ by: Schema.Record(Email, Schema.String) }),
    json: { by: { [email]: "x" } },
    kept: { by: {} },
  },
  {
    name: "a renamed field takes its whole object with it",
    schema: Schema.Struct({
      person: Schema.Struct({ id: Schema.String, email: Email }).pipe(
        Schema.encodeKeys({ email: "e" }),
      ),
    }),
    json: { person: { id: "1", e: email } },
    kept: { person: null },
  },
  {
    name: "a choice of shapes goes as a whole",
    schema: Schema.Struct({
      to: Schema.Union([Schema.Struct({ email: Email }), Schema.Struct({ id: Schema.Int })]),
    }),
    json: { to: { email } },
    kept: { to: null },
  },
  { name: "a payload that is itself personal is null", schema: Email, json: email, kept: null },
  {
    name: "nothing personal, nothing changed",
    schema: Schema.Struct({ id: Schema.String }),
    json: { id: "1" },
    kept: { id: "1" },
  },
])("$name", ({ schema, json, kept }) =>
  Effect.sync(() => {
    expect(PersonalData.redactor(schema)(json)).toEqual(kept);
    expect(PersonalData.redactor(schema, ["contact"])(json)).toEqual(json);
    expect(PersonalData.redactor(schema, ["financial"])(json)).toEqual(kept);
  }),
);
