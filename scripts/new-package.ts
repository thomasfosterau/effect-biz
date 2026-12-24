/**
 * Creates a domain package: `packages/<name>/` with one entity, its event, its
 * repository port and contract test, a guide, and every workspace edit that
 * docs/CONTRIBUTING.md's "Adding a package" lists.
 *
 *     node scripts/new-package.ts <name> "<description>" [--entity <Entity>]
 *
 * Safe to run again: a file that exists is left as it is, and an edit already
 * made is not made twice.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const USAGE = 'usage: node scripts/new-package.ts <name> "<description>" [--entity <Entity>]';
const SCOPE = "@thomasfosterau/effect-biz";
const root = fileURLToPath(new URL("..", import.meta.url));

/** What the package is made from. */
interface Spec {
  /** Its directory and the end of its published name: `field-service`. */
  readonly name: string;
  /** One line, for the manifest and the README. */
  readonly description: string;
  /** Its first entity, which names its modules: `WorkOrder`. */
  readonly entity: string;
}

const fail = (message: string): never => {
  console.error(message);
  return process.exit(1);
};

/** `workOrder` for `WorkOrder`. */
const camel = Str.uncapitalize;

/** `work-order` for `WorkOrder`. */
const kebab = (entity: string): string => entity.replace(/(?<=[a-z])(?=[A-Z])/g, "-").toLowerCase();

/** `work order` for `WorkOrder`. */
const words = (entity: string): string => kebab(entity).replaceAll("-", " ");

/** `FieldService` for `field-service`. */
const pascal = (name: string): string => name.split("-").map(Str.capitalize).join("");

const readSpec = (): Spec => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { entity: { type: "string" } },
  });
  const [name = "", description = "", ...rest] = positionals;
  if (Str.isEmpty(description.trim()) || Arr.isReadonlyArrayNonEmpty(rest)) return fail(USAGE);
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || name === "core") {
    return fail(`"${name}" is not a package name: use kebab case, such as field-service`);
  }
  const entity = values.entity ?? pascal(name);
  // Letters only: the test runner resolves a package's own subpaths by that pattern.
  if (!/^[A-Z][A-Za-z]*$/.test(entity)) {
    return fail(`"${entity}" is not an entity name: give one with --entity, such as WorkOrder`);
  }
  return { name, description: description.trim().replace(/\.$/, ""), entity };
};

// ---------------------------------------------------------------------------
// The package's own files
// ---------------------------------------------------------------------------

/** JSON text, which `vp fmt` lays out. */
const json = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** The `exports` conditions of a module. */
const entry = (module: string) => ({
  types: `./dist/${module}.d.ts`,
  default: `./dist/${module}.js`,
});

const manifest = ({ name, description, entity }: Spec): string => {
  const subpaths = [entity, `${entity}Event`, `${entity}Repository`];
  return json({
    $schema: "https://www.schemastore.org/package",
    name: `${SCOPE}-${name}`,
    version: "0.0.0",
    private: true,
    description,
    keywords: Arr.dedupe(["effect", "erp", name, "typescript"]),
    homepage: "https://github.com/thomasfosterau/effect-biz#readme",
    bugs: { url: "https://github.com/thomasfosterau/effect-biz/issues" },
    license: "MIT",
    author: "Thomas Foster <me@thomasfoster.au>",
    repository: {
      type: "git",
      url: "https://github.com/thomasfosterau/effect-biz.git",
      directory: `packages/${name}`,
    },
    files: ["dist", "README.md", "LICENSE.md"],
    type: "module",
    sideEffects: false,
    types: "./dist/index.d.ts",
    exports: {
      ".": entry("index"),
      ...R.fromEntries(subpaths.map((module) => [`./${module}`, entry(module)] as const)),
    },
    publishConfig: { access: "public" },
    dependencies: { [SCOPE]: "workspace:^" },
    devDependencies: R.fromEntries(
      [
        "@effect/language-service",
        "@effect/vitest",
        "@types/node",
        "@vitest/coverage-istanbul",
        "effect",
        "vitest",
      ].map((dependency) => [dependency, "catalog:"] as const),
    ),
    peerDependencies: { effect: "catalog:peers" },
  });
};

const tsconfig = ({ name }: Spec): string => `{
  "$schema": "https://raw.githubusercontent.com/Effect-TS/language-service/refs/heads/main/schema.json",
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "types": ["node"],
    // Every workspace package resolves to its \`src/\` here, so type-aware lint
    // never depends on a build. tsconfig.check.json maps only this package.
    "paths": {
      "${SCOPE}-${name}": ["./src/index.ts"],
      "${SCOPE}-${name}/*": ["./src/*.ts"],
      "${SCOPE}": ["../core/src/index.ts"],
      "${SCOPE}/*": ["../core/src/*.ts"]
    }
  },
  "include": ["src", "tests"]
}
`;

const tsconfigCheck = ({ name }: Spec): string => `{
  // The type gate (\`check\` task): tsconfig.json's program, with the siblings
  // resolved through their \`exports\` to \`dist/\`, as a consumer sees them.
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "paths": {
      "${SCOPE}-${name}": ["./src/index.ts"],
      "${SCOPE}-${name}/*": ["./src/*.ts"]
    }
  }
}
`;

const VITE_CONFIG = `import { packageConfig } from "../../vite.package.ts";

export default packageConfig({
  url: import.meta.url,
  coverage: { statements: 70, branches: 80, functions: 90, lines: 70 },
});
`;

const agents = ({ name, description, entity }: Spec): string => `# ${SCOPE}-${name}

${description}. Guide: [\`docs/${name}/\`](../../docs/${name}/).

## Boundary

Imports only core.

## Invariants

- **Private until the owner publishes it** (\`"private": true\`, no changesets). Never remove \`private\` in a feature PR ([PUBLISHING.md → A new package](../../docs/PUBLISHING.md#a-new-package)).
- **An event carries ids**, never a name or other personal data.

## Terms

- **${Str.capitalize(words(entity))}** — to define.
`;

/** The example the README and the repository's doc comment share. */
const example = ({ name, entity }: Spec): string => `import { Effect, Layer } from "effect";
import * as Actor from "${SCOPE}/Actor";
import * as Audit from "${SCOPE}/Audit";
import * as Id from "${SCOPE}/Id";
import * as Tenancy from "${SCOPE}/Tenancy";
import * as ${entity} from "${SCOPE}-${name}/${entity}";
import * as ${entity}Repository from "${SCOPE}-${name}/${entity}Repository";

const program = Effect.gen(function* () {
  const repository = yield* ${entity}Repository.${entity}Repository;
  yield* repository.insert(
    new ${entity}.${entity}({
      id: yield* Id.generate(${entity}.${entity}Id),
      name: "Example",
      extensions: {},
      audit: yield* Audit.created,
    }),
  );
  return (yield* repository.find({ search: "example" })).items.length;
});

const found = Effect.runSync(
  program.pipe(
    Effect.provide(Layer.merge(${entity}Repository.layerMemory, Id.layer)),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("example")),
  ),
);
console.log(found); // 1`;

const readme = (spec: Spec): string => `# ${SCOPE}-${spec.name}

**Disclaimer:** This is an experiment. Don't use it in production.

**Not published yet.** The package is \`"private": true\` until its npm bootstrap and trusted publisher exist; removing \`private\` (with its first changeset) is the owner's step ([PUBLISHING.md](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/PUBLISHING.md#a-new-package)).

${spec.description}.

## Install

\`\`\`sh
pnpm add effect ${SCOPE} ${SCOPE}-${spec.name}
\`\`\`

## Example

\`\`\`ts
${example(spec)}
\`\`\`

## Entry points

| Subpath | Purpose |
| --- | --- |
| \`./${spec.entity}\` | The \`${spec.entity}\` entity. |
| \`./${spec.entity}Event\` | The domain events its commands record. |
| \`./${spec.entity}Repository\` | The persistence port, and \`layerMemory\`. |

## Links

- [effect-biz](https://github.com/thomasfosterau/effect-biz): the package family, its roadmap and the core's conventions.

## License

MIT © Thomas Foster
`;

const guide = (spec: Spec): string => `# ${Str.capitalize(words(spec.entity))}s

${spec.description}.

The [README](../../packages/${spec.name}/README.md) has a first example.
`;

const index = ({ name, description, entity }: Spec): string => `/**
 * ${description}. See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * \`\`\`ts
 * import { name } from "${SCOPE}-${name}";
 *
 * console.log(name); // "${SCOPE}-${name}"
 * \`\`\`
 */
export const name = "${SCOPE}-${name}";

export * as ${entity} from "./${entity}.js";
export * as ${entity}Event from "./${entity}Event.js";
export * as ${entity}Repository from "./${entity}Repository.js";
`;

const entityModule = ({ name, entity }: Spec): string => `/**
 * The ${words(entity)} model.
 *
 * @module
 */

import * as Audit from "${SCOPE}/Audit";
import * as Extension from "${SCOPE}/Extension";
import * as Id from "${SCOPE}/Id";
import * as Schema from "effect/Schema";

/** The kind of entity a ${words(entity)} is: what errors, events, extensions and policies name. */
export const ENTITY = "${entity}";

/** The id of a ${words(entity)}. */
export const ${entity}Id = Id.make("${entity}Id");

/** The id of a ${words(entity)}. */
export type ${entity}Id = typeof ${entity}Id.Type;

/** A ${words(entity)}. */
export class ${entity} extends Schema.Class<${entity}, { readonly brand: unique symbol }>("@effect-biz-${name}/${entity}/${entity}")({
  /** Its id. */
  id: ${entity}Id,
  /** What people call it. */
  name: Schema.Trimmed.check(Schema.isNonEmpty()),
  /** The host's own fields (\`Extension\`). */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}
`;

const eventModule = ({ name, entity }: Spec): string => {
  const type = `${name}.${kebab(entity)}.created`;
  return `/**
 * The events a ${words(entity)}'s commands record, each at version 1. A payload
 * carries ids, never a name or other personal data.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as DomainEvent from "${SCOPE}/DomainEvent";
import * as Schema from "effect/Schema";
import * as ${entity} from "./${entity}.js";

/**
 * A ${words(entity)} was created.
 *
 * @example
 * \`\`\`ts
 * import * as ${entity}Event from "${SCOPE}-${name}/${entity}Event";
 *
 * console.log(${entity}Event.Created.type, ${entity}Event.Created.version); // "${type}" 1
 * \`\`\`
 */
export const Created = DomainEvent.make("${type}", Schema.Struct({ ${camel(entity)}Id: ${entity}.${entity}Id }));
`;
};

const repositoryModule = (spec: Spec): string => {
  const { name, entity } = spec;
  const commented = example(spec)
    .split("\n")
    .map((line) => (line === "" ? " *" : ` * ${line}`))
    .join("\n");
  return `/**
 * The persistence port for ${words(entity)}s, and its in-memory layer.
 *
 * See {@link ${entity}Repository} for an example.
 *
 * @module
 */

import * as Entity from "${SCOPE}/Entity";
import * as Memory from "${SCOPE}/Memory";
import type * as Repository from "${SCOPE}/Repository";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ${entity} from "./${entity}.js";

/** A ${words(entity)} as an effect-domain type and aggregate, for the layers that store it. */
export const entity = /* @__PURE__ */ Entity.make(${entity}.ENTITY, ${entity}.${entity});

/**
 * The persistence port for ${words(entity)}s, scoped to the current tenant.
 *
 * @example
 * \`\`\`ts
${commented}
 * \`\`\`
 */
export class ${entity}Repository extends Context.Service<${entity}Repository, Repository.Port<${entity}.${entity}, ${entity}.${entity}Id>>()("@effect-biz-${name}/${entity}Repository/${entity}Repository") {}

/** An in-memory {@link ${entity}Repository} over core's \`Memory\`, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<${entity}Repository> = /* @__PURE__ */ Layer.effect(
  ${entity}Repository,
  Effect.map(Memory.makeStore<${entity}.${entity}Id, ${entity}.${entity}>(), (store) =>
    ${entity}Repository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
`;
};

const contractTest = ({ entity }: Spec): string => `import { layer } from "@effect/vitest";
import * as Audit from "${SCOPE}/Audit";
import * as Id from "${SCOPE}/Id";
import * as Testing from "${SCOPE}/Testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import * as ${entity} from "../src/${entity}.ts";
import * as ${entity}Repository from "../src/${entity}Repository.ts";

const contract = Testing.repositoryContract({
  repository: Effect.service(${entity}Repository.${entity}Repository),
  make: Effect.gen(function* () {
    return new ${entity}.${entity}({
      id: yield* Id.generate(${entity}.${entity}Id),
      name: "First",
      extensions: {},
      audit: yield* Audit.created,
    });
  }),
  change: (${camel(entity)}) =>
    new ${entity}.${entity}({ ...Struct.omit(${camel(entity)}, ["name"]), name: "Renamed" }),
});

layer(Layer.merge(${entity}Repository.layerMemory, Id.layerSequential), { buildPerTest: true })(
  "${entity}Repository.layerMemory",
  (it) => {
    it.effect.each(contract.map((rule) => [rule.name, rule] as const))("%s", ([_name, rule]) => rule.run);
  },
);
`;

/** Every file the package starts with, by its path from the workspace root. */
const filesOf = (spec: Spec): ReadonlyArray<readonly [string, string]> => {
  const { name, entity } = spec;
  const directory = `packages/${name}`;
  return [
    [`${directory}/package.json`, manifest(spec)],
    [`${directory}/tsconfig.json`, tsconfig(spec)],
    [`${directory}/tsconfig.check.json`, tsconfigCheck(spec)],
    [`${directory}/vite.config.ts`, VITE_CONFIG],
    [`${directory}/AGENTS.md`, agents(spec)],
    [`${directory}/CLAUDE.md`, "@AGENTS.md\n"],
    [`${directory}/README.md`, readme(spec)],
    [`${directory}/src/index.ts`, index(spec)],
    [`${directory}/src/${entity}.ts`, entityModule(spec)],
    [`${directory}/src/${entity}Event.ts`, eventModule(spec)],
    [`${directory}/src/${entity}Repository.ts`, repositoryModule(spec)],
    [`${directory}/tests/${entity}Repository.test.ts`, contractTest(spec)],
    [`docs/${name}/${kebab(entity)}s.md`, guide(spec)],
  ];
};

// ---------------------------------------------------------------------------
// The workspace's lists of packages
// ---------------------------------------------------------------------------

/** One edit: the text of a workspace file with this package in it. */
interface Edit {
  readonly file: string;
  /** What the file holds once the edit is made. */
  readonly has: string;
  readonly apply: (text: string) => Option.Option<string>;
}

/**
 * Adds `line` to the run of lines `sibling` matches, before the first that
 * sorts after it, and puts a comma after the line it follows where the run
 * is comma-separated.
 */
const intoLines =
  (sibling: RegExp, line: string) =>
  (text: string): Option.Option<string> => {
    const lines = text.split("\n");
    const start = lines.findIndex((candidate) => sibling.test(candidate));
    if (start === -1) return Option.none();
    const run = Arr.takeWhile(Arr.drop(lines, start), (candidate) => sibling.test(candidate));
    const later = run.findIndex((candidate) => candidate.trim() > line);
    const at = start + (later === -1 ? run.length : later);
    const indent = /^\s*/.exec(lines[start] ?? "")?.[0] ?? "";
    const isLast = later === -1 && !(run.at(-1) ?? "").endsWith(",");
    const before = isLast ? [...lines.slice(0, at - 1), `${lines[at - 1]},`] : lines.slice(0, at);
    const added = isLast ? line : `${line},`;
    return Option.some([...before, `${indent}${added}`, ...lines.slice(at)].join("\n"));
  };

/** Replaces the first match of `pattern`. */
const replacing =
  (pattern: RegExp, by: (match: string) => string) =>
  (text: string): Option.Option<string> =>
    pattern.test(text) ? Option.some(text.replace(pattern, (match) => by(match))) : Option.none();

const editsOf = ({ name, description }: Spec): ReadonlyArray<Edit> => {
  const published = `${SCOPE}-${name}`;
  const at = "../../packages";
  return [
    {
      file: "README.md",
      has: `](packages/${name}) |`,
      // At the end: the table is in reading order, not sorted.
      apply: replacing(
        /(\n\| \[`@thomasfosterau\/.*)+/,
        (rows) =>
          `${rows}\n| [\`${published}\`](packages/${name}) | ${description.replaceAll("|", "\\|")}. Not published yet |`,
      ),
    },
    {
      file: "vite.config.ts",
      has: `"${published}",`,
      apply: intoLines(/^ {2}"@thomasfosterau\/effect-biz/, `"${published}"`),
    },
    {
      file: "tsconfig.json",
      has: `"packages/${name}"`,
      apply: intoLines(/^\s*\{ "path": "packages\//, `{ "path": "packages/${name}" }`),
    },
    {
      file: ".fallowrc.json",
      has: `"packages/${name}/src/**"`,
      apply: intoLines(
        /^\s*\{ "name": "/,
        `{ "name": "${name}", "patterns": ["packages/${name}/src/**"] }`,
      ),
    },
    {
      file: ".fallowrc.json",
      has: `{ "from": "${name}",`,
      apply: intoLines(/^\s*\{ "from": "/, `{ "from": "${name}", "allow": ["core"] }`),
    },
    {
      file: "tests/dist-consumer/package.json",
      has: `"${published}":`,
      apply: intoLines(/^\s*"@thomasfosterau\/effect-biz/, `"${published}": "workspace:*"`),
    },
    {
      file: "tests/dist-consumer/tsconfig.json",
      has: `"${published}":`,
      apply: replacing(
        /\n( *)"@thomasfosterau\/effect-biz\/\*": .*,/,
        (match) =>
          `${match}\n"${published}": ["${at}/${name}/dist/index.d.ts"],\n"${published}/*": ["${at}/${name}/dist/*.d.ts"],`,
      ),
    },
    {
      file: "tests/dist-consumer/vite.config.ts",
      has: `"${published}#build"`,
      apply: intoLines(/^\s*"@thomasfosterau\/effect-biz.*#build"/, `"${published}#build"`),
    },
    {
      file: "tests/dist-consumer/src/subpaths.ts",
      has: `"${name}"`,
      apply: replacing(
        /const PACKAGES = \[[^\]]*/,
        (match) => `${match.replace(/,\s*$/, "")}, "${name}"`,
      ),
    },
  ];
};

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const spec = readSpec();

const write = (file: string, text: string): string => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
  return file;
};

const created = filesOf(spec)
  .filter(([file]) => !existsSync(join(root, file)))
  .map(([file, text]) => write(file, text));

// The same in every package, so copied rather than repeated here.
const copied = ["LICENSE.md", "docgen.json"]
  .map((file) => [`packages/core/${file}`, `packages/${spec.name}/${file}`] as const)
  .filter(([_from, to]) => !existsSync(join(root, to)));
copied.forEach(([from, to]) => copyFileSync(join(root, from), join(root, to)));

const edited = editsOf(spec).flatMap(({ file, has, apply }) => {
  const text = readFileSync(join(root, file), "utf8");
  if (text.includes(has)) return [];
  return Option.match(apply(text), {
    onNone: () => fail(`${file} no longer lists the packages where this script adds one`),
    onSome: (next) => [write(file, next)],
  });
});

// The templates' line breaks depend on the names in them.
const touched = Arr.dedupe([...created, ...edited]);
if (Arr.isReadonlyArrayNonEmpty(touched)) {
  const { status } = spawnSync("vp", ["fmt", "--write", ...touched], {
    cwd: root,
    stdio: "inherit",
  });
  if (status !== 0) fail("vp fmt failed: format the files above by hand");
}

console.log(`
packages/${spec.name}: ${created.length + copied.length} files created, ${edited.length} workspace edits made.

Left to do:
  1. vp install, and commit pnpm-lock.yaml.
  2. Write the model in src/${spec.entity}.ts, the terms and invariants in AGENTS.md, and the guide in docs/${spec.name}/.
  3. To import another package than core: add it to package.json, tsconfig.json's paths, .fallowrc.json's rule, and
     the boundary in AGENTS.md and docs/CONTRIBUTING.md.
  4. Raise the coverage floor in vite.config.ts to a few points below what the suite reaches.
  5. vp run ci`);
