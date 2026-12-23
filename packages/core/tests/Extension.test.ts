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
