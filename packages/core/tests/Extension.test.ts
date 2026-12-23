import { expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Extension from "../src/Extension.ts";
import * as PersonalData from "../src/PersonalData.ts";

const Loyalty = Extension.make({
  entity: "Party",
  namespace: "acme.loyalty",
  schema: Schema.Struct({ points: Schema.Int, since: Schema.DateTimeUtcFromString }),
});

const Birthday = Extension.make({
  entity: "Party",
  namespace: "acme.birthday",
  schema: Schema.Struct({
    nested: Schema.OptionFromNullOr(
      Schema.Struct({ on: Schema.String.pipe(PersonalData.annotate("identity")) }),
    ),
  }),
});

const Hazard = Extension.make({
  entity: "Product",
  namespace: "acme.hazard",
  schema: Schema.String,
});

const since = DateTime.makeUnsafe("2026-01-01T00:00:00Z");

const Survey = Extension.make({
  entity: "Party",
  namespace: "acme.survey",
  schema: Schema.Struct({
    source: Schema.OptionFromNullOr(Schema.String),
    score: Schema.optionalKey(Schema.Int),
    'a "quoted" name': Schema.optionalKey(Schema.String),
  }),
});

layer(Extension.layer([Loyalty, Birthday, Hazard]))("Extension", (it) => {
  it.effect("stores a valid value as JSON and reads it back decoded", () =>
    Effect.gen(function* () {
      const registry = yield* Extension.ExtensionRegistry;
      const extensions = yield* registry.validate("Party", yield* Loyalty.of({ points: 3, since }));
      expect(extensions).toEqual({
        "acme.loyalty": { points: 3, since: "2026-01-01T00:00:00.000Z" },
      });
      expect(yield* Loyalty.get({ extensions })).toEqual(Option.some({ points: 3, since }));
      expect(yield* Birthday.get({ extensions })).toEqual(Option.none());
    }),
  );

  it.effect("refuses an invalid value, and a namespace the entity has no extension under", () =>
    Effect.gen(function* () {
      const registry = yield* Extension.ExtensionRegistry;
      const refused = yield* Effect.flip(
        registry.validate("Party", {
          "acme.loyalty": { points: "secret", since: "2026-01-01T00:00:00.000Z" },
          "acme.hazard": "secret",
          "acme.unknown": "secret",
        }),
      );
      expect(refused.issues.map(({ path }) => path.join("/")).toSorted()).toEqual([
        "extensions/acme.hazard",
        "extensions/acme.loyalty/points",
        "extensions/acme.unknown",
      ]);
      expect(refused.message).not.toContain("secret");
    }),
  );

  it.effect("makes a condition of values as they are stored, one or several a field", () =>
    Effect.gen(function* () {
      const condition = yield* Loyalty.where({ points: [3, 4], since });
      expect(condition.fields).toEqual([
        { name: "points", values: [3, 4] },
        { name: "since", values: ["2026-01-01T00:00:00.000Z"] },
      ]);
      const survey = yield* Survey.where({ source: Option.some("web"), score: 0 });
      expect(survey.fields).toEqual([
        { name: "source", values: ["web"] },
        { name: "score", values: [0] },
      ]);
    }),
  );

  it.effect("refuses a value to compare to that the schema refuses or stores as nothing", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.all(
        [
          Effect.flip(Loyalty.where({ points: 1.5 })),
          Effect.flip(Survey.where({ source: Option.none() })),
          Effect.flip(Survey.where({ 'a "quoted" name': "x" })),
        ],
        { concurrency: 1 },
      );
      expect(refused.map(({ issues }) => issues[0]?.path)).toEqual([
        ["extensions", "acme.loyalty", "points"],
        ["extensions", "acme.survey", "source"],
        ["extensions", "acme.survey", 'a "quoted" name'],
      ]);
    }),
  );

  it.effect("refuses a condition on an extension not registered for the entity", () =>
    Effect.gen(function* () {
      const registry = yield* Extension.ExtensionRegistry;
      const loyalty = yield* Loyalty.where({ points: 3 });
      yield* registry.checkConditions("Party", [loyalty]);
      const refused = yield* Effect.all(
        [
          Effect.flip(registry.checkConditions("Product", [loyalty])),
          Effect.flip(
            registry.checkConditions("Party", [loyalty, yield* Survey.where({ score: 1 })]),
          ),
        ],
        { concurrency: 1 },
      );
      expect(refused.map(({ issues }) => issues[0]?.path)).toEqual([
        ["extensions", 0],
        ["extensions", 1],
      ]);
    }),
  );

  it.effect("refuses every namespace for an entity with no extension of its own", () =>
    Effect.gen(function* () {
      const registry = yield* Extension.ExtensionRegistry;
      const refused = yield* Effect.flip(
        registry.validate("Shipment", { "acme.hazard": "secret" }),
      );
      expect(refused.issues.map(({ path }) => path)).toEqual([["extensions", "acme.hazard"]]);
      expect(refused.message).not.toContain("secret");
      expect(yield* registry.validate("Shipment", {})).toEqual({});
    }),
  );

  it.effect("publishes no extension that holds personal data, however deep", () =>
    Effect.gen(function* () {
      const registry = yield* Extension.ExtensionRegistry;
      const loyalty = yield* Loyalty.of({ points: 3, since });
      const birthday = yield* Birthday.of({ nested: Option.some({ on: "1990-01-01" }) });
      expect(registry.publishable("Party", { ...loyalty, ...birthday })).toEqual(loyalty);
    }),
  );
});

it.effect("refuses to register one namespace twice for an entity", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.scoped(Layer.build(Extension.layer([Loyalty, Hazard, Loyalty]))),
    );
    expect(Exit.hasDies(exit)).toBe(true);
  }),
);
