import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { as, otherTenant, tenant } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

/** What the calls of an importer were given. */
class Log extends Context.Service<Log, Ref.Ref<ReadonlyArray<unknown>>>()("test/Log") {
  static readonly empty = Effect.provideServiceEffect(Log, Ref.make<ReadonlyArray<unknown>>([]));
  static readonly add = (...entry: ReadonlyArray<string>) =>
    Log.use(Ref.update(Array.append(entry)));
  static readonly all = Log.use(Ref.get);
}

const PetId = Schema.String.check(Schema.isPattern(/^pet-/));

const pets = {
  name: "test.pets",
  entity: "Pet",
  id: PetId,
  scope: "tenant",
  row: Schema.Struct({ tag: Schema.String, mother: Schema.optionalKey(Schema.String) }),
  key: ["tag"],
  references: Schema.Struct({ mother: Importer.reference("test.pets", PetId) }),
  create: ({ tag }: { readonly tag: string }, { mother }: { mother: Option.Option<string> }) =>
    Effect.gen(function* () {
      yield* Log.add(
        yield* Tenancy.currentTenant,
        tag,
        Option.getOrElse(mother, () => "none"),
      );

      return `pet-${tag}`;
    }),
} as const;

/** Why an effect died. */
const reasonOf = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "it did not",
  );

describe("make", () => {
  it.effect("saves with the importer's services, as whoever asks at the time", () =>
    Effect.gen(function* () {
      // Made for one tenant, and used by another.
      const importer = yield* Importer.make(pets).pipe(as("ana", otherTenant));
      const reading = yield* Effect.fromResult(importer.read({ tag: "rex" }, ["tag"]));
      const id = yield* reading.create({ mother: "pet-molly" }).pipe(as("ana"));
      yield* reading.create({}).pipe(as("ana"));

      expect(id).toBe("pet-rex");
      expect(yield* Log.all).toEqual([
        [tenant, "rex", "pet-molly"],
        [tenant, "rex", "none"],
      ]);
    }).pipe(Log.empty),
  );

  it.effect("leaves a record as it is when it has no way to change one", () =>
    Effect.gen(function* () {
      const importer = yield* Importer.make(pets);
      const reading = yield* Effect.fromResult(importer.read({ tag: "rex" }, ["tag"]));
      yield* reading.update("pet-rex", {}).pipe(as("ana"));

      expect(importer.canUpdate).toBe(false);
      expect(yield* Log.all).toEqual([]);
    }).pipe(Log.empty),
  );

  it.effect("checks a row with its references, where it has a check", () =>
    Effect.gen(function* () {
      const importer = yield* Importer.make({
        ...pets,
        check: ({ tag }, { mother }) =>
          Log.add(
            tag,
            Option.getOrElse(mother, () => "none"),
          ),
      });
      const reading = yield* Effect.fromResult(importer.read({ tag: "rex" }, ["tag"]));
      const check = yield* Effect.fromOption(reading.check);
      yield* check({ mother: "pet-molly" }).pipe(as("ana"));

      expect(yield* Log.all).toEqual([["rex", "pet-molly"]]);
    }).pipe(Log.empty),
  );

  it.effect("never saves with an id of another kind", () =>
    Effect.gen(function* () {
      const importer = yield* Importer.make(pets);
      const reading = yield* Effect.fromResult(importer.read({ tag: "rex" }, ["tag"]));
      const reason = yield* reasonOf(reading.create({ mother: "dog-1" }).pipe(as("ana")));

      expect(reason).toContain("SchemaError");
      expect(yield* Log.all).toEqual([]);
    }).pipe(Log.empty),
  );
});

describe("cells", () => {
  const Cells = Schema.Struct({
    isKept: Importer.YesOrNo,
    tags: Importer.several(Schema.String.check(Schema.isMaxLength(3))),
  });
  const read = Schema.decodeUnknownEffect(Cells);

  it.effect("say yes or no as people write it, and hold a list", () =>
    Effect.gen(function* () {
      expect(yield* read({ isKept: "YES", tags: "a; b;;a " })).toEqual({
        isKept: true,
        tags: ["a", "b"],
      });
      expect(yield* read({ isKept: "0", tags: ";" })).toEqual({ isKept: false, tags: [] });
      const wrong = yield* Effect.exit(read({ isKept: "maybe", tags: "a" }));
      const long = yield* Effect.exit(read({ isKept: "no", tags: "a;long" }));
      expect([wrong, long].map(Exit.isFailure)).toEqual([true, true]);
    }),
  );
});

describe("layer", () => {
  const built = (...names: ReadonlyArray<string>) =>
    Layer.build(
      Importer.layer(
        Effect.forEach(names, (name) => Importer.make({ ...pets, name }), { concurrency: 1 }),
      ),
    ).pipe(
      Effect.map((services) => Context.get(services, Importer.Importers)),
      Effect.scoped,
      Log.empty,
    );

  it.effect("refuses two importers of one name, and a reference to one that is not there", () =>
    Effect.gen(function* () {
      expect(yield* reasonOf(built("test.pets", "test.pets"))).toContain("one name");
      expect(yield* reasonOf(built("test.dogs"))).toContain("test.pets, which is not there");
    }),
  );

  it.effect("refuses an importer with a secret in its key, which is kept as it is", () =>
    Effect.gen(function* () {
      const encryption = Encryption.Encryption.of({
        currentKey: Effect.succeed("none"),
        encrypt: () => Effect.die("It encrypted"),
        decrypt: () => Effect.die("It decrypted"),
      });
      const importer = Importer.make({ ...pets, secrets: { fields: ["tag"], encryption } });
      const reason = yield* reasonOf(
        Layer.build(Importer.layer(Effect.map(importer, Array.of))).pipe(Effect.scoped, Log.empty),
      );
      expect(reason).toContain("secret in its key");
    }),
  );

  it.effect("finds an importer by its name", () =>
    Effect.gen(function* () {
      const importers = yield* built("test.pets", "test.dogs");
      expect(Array.map(importers.all, ({ name }) => name)).toEqual(["test.dogs", "test.pets"]);
      expect((yield* importers.get("test.dogs")).name).toBe("test.dogs");
      expect(yield* Effect.flip(importers.get("test.cats"))).toMatchObject({
        code: "imports.unknown-importer",
      });
    }),
  );
});

describe("faultsOf", () => {
  it("leaves out an error's key and ids, which may be the file's words", () => {
    const errors = [
      new BizError.AlreadyExists({ entity: "Person", key: "secret" }),
      new BizError.NotFound({ entity: "Person", id: "secret" }),
      new BizError.ConcurrencyConflict({ entity: "Person", id: "secret", expected: 1, actual: 2 }),
      new BizError.InvalidTransition({
        entity: "Person",
        id: "secret",
        from: "archived",
        command: "update",
      }),
      new BizError.Forbidden({ action: "person:create", resource: "secret" }),
    ];
    const faults = Array.flatMap(errors, Importer.faultsOf);
    expect(Array.map(faults, ({ code }) => code)).toEqual([
      "imports.already-exists",
      "imports.not-found",
      "imports.conflict",
      "imports.invalid-transition",
      "imports.forbidden",
    ]);
    expect(Array.map(faults, ({ message }) => message).join("\n")).not.toMatch(/secret/);
  });
});

describe("departments", () => {
  it.effect("takes a department out of its parent when the file no longer names one", () =>
    Effect.gen(function* () {
      const log = yield* Log;
      const saved = yield* sampleOf(Department.Department);
      const parent = saved.id;
      const departments = yield* Layer.build(
        Layer.mock(Departments.Departments)({
          create: (input) => Effect.as(Ref.update(log, Array.append([input])), saved),
          update: (id, input) => Effect.as(Ref.update(log, Array.append([id, input])), saved),
        }),
      );
      const importer = yield* DepartmentImporter.departments.pipe(
        Effect.provideContext(departments),
      );
      const reading = yield* Effect.fromResult(
        importer.read({ code: "OPS", name: "Operations" }, ["code", "name", "parent"]),
      );
      yield* reading.create({ parent }).pipe(as("ana"));
      yield* reading.create({}).pipe(as("ana"));
      yield* reading.update(saved.id, {}).pipe(as("ana"));

      expect(yield* Log.all).toEqual([
        [{ code: "OPS", name: "Operations", parentId: parent }],
        [{ code: "OPS", name: "Operations" }],
        [saved.id, { name: "Operations", parentId: Option.none() }],
      ]);
    }).pipe(Log.empty),
  );
});
