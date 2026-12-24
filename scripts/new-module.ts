/**
 * Creates a domain module of core: `packages/core/src/<name>/` with one entity,
 * its event, its repository port and contract test, a guide, and every
 * workspace edit that docs/CONTRIBUTING.md's "Adding a module" lists.
 *
 *     node scripts/new-module.ts <name> "<description>" [--entity <Entity>]
 *
 * Safe to run again: a file that exists is left as it is, and an edit already
 * made is not made twice.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const USAGE = 'usage: node scripts/new-module.ts <name> "<description>" [--entity <Entity>]';
const SCOPE = "@thomasfosterau/effect-biz";
/** Directories of core, or of its guides, that are no domain module. */
const RESERVED = /^(core|internal|payments|payments-stripe)$/;
const root = fileURLToPath(new URL("..", import.meta.url));

/** What the module is made from. */
interface Spec {
  /** Its directory and its subpath of core: `field-service`. */
  readonly name: string;
  /** One line, for the README and the guide. */
  readonly description: string;
  /** Its first entity, which names its files: `WorkOrder`. */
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
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || RESERVED.test(name)) {
    return fail(`"${name}" is not a module name: use kebab case, such as field-service`);
  }
  const entity = values.entity ?? pascal(name);
  // Letters only: the test runner resolves core's own subpaths by that pattern.
  if (!/^[A-Z][A-Za-z]*$/.test(entity)) {
    return fail(`"${entity}" is not an entity name: give one with --entity, such as WorkOrder`);
  }
  return { name, description: description.trim().replace(/\.$/, ""), entity };
};

// ---------------------------------------------------------------------------
// The module's own files
// ---------------------------------------------------------------------------

const agents = ({ name, description, entity }: Spec): string => `# \`${SCOPE}/${name}\`

${description}. Guide: [\`docs/${name}/\`](../../../../docs/${name}/).

## Boundary

Imports only core's foundation (\`packages/core/src/*.ts\`).

## Invariants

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
import * as ${entity} from "${SCOPE}/${name}/${entity}";
import * as ${entity}Repository from "${SCOPE}/${name}/${entity}Repository";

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

const guide = (spec: Spec): string => `# ${Str.capitalize(words(spec.name))}

${spec.description}.

## Example

\`\`\`ts
${example(spec)}
\`\`\`

## Entry points

| Subpath | Purpose |
| --- | --- |
| \`./${spec.name}/${spec.entity}\` | The \`${spec.entity}\` entity. |
| \`./${spec.name}/${spec.entity}Event\` | The domain events its commands record. |
| \`./${spec.name}/${spec.entity}Repository\` | The persistence port, and \`layerMemory\`. |
`;

const index = ({ description, entity }: Spec): string => `/**
 * ${description}.
 *
 * @module
 */

export * as ${entity} from "./${entity}.js";
export * as ${entity}Event from "./${entity}Event.js";
export * as ${entity}Repository from "./${entity}Repository.js";
`;

const entityModule = ({ name, entity }: Spec): string => `/**
 * The ${words(entity)} model.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Schema from "effect/Schema";

/** The kind of entity a ${words(entity)} is: what errors, events, extensions and policies name. */
export const ENTITY = "${entity}";

/** The id of a ${words(entity)}. */
export const ${entity}Id = Id.make("${entity}Id");

/** The id of a ${words(entity)}. */
export type ${entity}Id = typeof ${entity}Id.Type;

/** A ${words(entity)}. */
export class ${entity} extends Schema.Class<${entity}, { readonly brand: unique symbol }>("@effect-biz/${name}/${entity}/${entity}")({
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

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as ${entity} from "./${entity}.js";

/**
 * A ${words(entity)} was created.
 *
 * @example
 * \`\`\`ts
 * import * as ${entity}Event from "${SCOPE}/${name}/${entity}Event";
 *
 * console.log(${entity}Event.Created.type, ${entity}Event.Created.version); // "${type}" 1
 * \`\`\`
 */
export const Created = DomainEvent.make("${type}", Schema.Struct({ ${camel(entity)}Id: ${entity}.${entity}Id }));

/** Every event of this module, for \`AuditTrail.subscriber\`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Created]);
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

import * as Entity from "../Entity.js";
import * as Memory from "../Memory.js";
import type * as Repository from "../Repository.js";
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
export class ${entity}Repository extends Context.Service<${entity}Repository, Repository.Port<${entity}.${entity}, ${entity}.${entity}Id>>()("@effect-biz/${name}/${entity}Repository/${entity}Repository") {}

/** An in-memory {@link ${entity}Repository} over core's \`Memory\`, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<${entity}Repository> = /* @__PURE__ */ Layer.effect(
  ${entity}Repository,
  Effect.map(Memory.makeStore<${entity}.${entity}Id, ${entity}.${entity}>(), (store) =>
    ${entity}Repository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
`;
};

const contractTest = ({ name, entity }: Spec): string => `import { layer } from "@effect/vitest";
import * as Audit from "../../src/Audit.ts";
import * as Id from "../../src/Id.ts";
import * as Testing from "../../src/Testing.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import * as ${entity} from "../../src/${name}/${entity}.ts";
import * as ${entity}Repository from "../../src/${name}/${entity}Repository.ts";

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

/** Every file the module starts with, by its path from the workspace root. */
const filesOf = (spec: Spec): ReadonlyArray<readonly [string, string]> => {
  const { name, entity } = spec;
  const directory = `packages/core/src/${name}`;
  return [
    [`${directory}/AGENTS.md`, agents(spec)],
    [`${directory}/CLAUDE.md`, "@AGENTS.md\n"],
    [`${directory}/index.ts`, index(spec)],
    [`${directory}/${entity}.ts`, entityModule(spec)],
    [`${directory}/${entity}Event.ts`, eventModule(spec)],
    [`${directory}/${entity}Repository.ts`, repositoryModule(spec)],
    [`packages/core/tests/${name}/${entity}Repository.test.ts`, contractTest(spec)],
    [`docs/${name}/README.md`, guide(spec)],
  ];
};

// ---------------------------------------------------------------------------
// The workspace's lists of modules
// ---------------------------------------------------------------------------

/** One edit: the text of a workspace file with this module in it. */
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

/** `package.json`'s lines for the module's subpaths, which `vp fmt` lays out. */
const exportsOf = ({ name, entity }: Spec): string =>
  ["index", entity, `${entity}Event`, `${entity}Repository`]
    .map((file) => {
      const key = file === "index" ? `./${name}` : `./${name}/${file}`;
      const dist = `./dist/${name}/${file}`;
      return `    "${key}": {\n      "types": "${dist}.d.ts",\n      "default": "${dist}.js"\n    },\n`;
    })
    .join("");

const editsOf = (spec: Spec): ReadonlyArray<Edit> => {
  const { name, description } = spec;
  return [
    {
      file: "README.md",
      has: `](docs/${name}/README.md) |`,
      // At the end: the table is in reading order, not sorted.
      apply: replacing(
        /(\n\| \[`\.\/[a-z-]+`\]\(docs\/.*)+/,
        (rows) =>
          `${rows}\n| [\`./${name}\`](docs/${name}/README.md) | ${description.replaceAll("|", "\\|")} |`,
      ),
    },
    {
      file: "packages/core/package.json",
      has: `"./${name}": {`,
      // Before the first domain module's subpaths, all of which follow the foundation's.
      apply: replacing(/ {4}"\.\/[a-z][a-z-]*": \{\n/, (first) => `${exportsOf(spec)}${first}`),
    },
    {
      file: ".fallowrc.json",
      has: `"packages/core/src/${name}/**"`,
      apply: intoLines(
        /^\s*\{ "name": "/,
        `{ "name": "${name}", "patterns": ["packages/core/src/${name}/**"] }`,
      ),
    },
    {
      file: ".fallowrc.json",
      has: `{ "from": "${name}",`,
      apply: intoLines(/^\s*\{ "from": "/, `{ "from": "${name}", "allow": ["foundation"] }`),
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

const edited = editsOf(spec).flatMap(({ file, has, apply }) => {
  const text = readFileSync(join(root, file), "utf8");
  if (text.includes(has)) return [];
  return Option.match(apply(text), {
    onNone: () => fail(`${file} no longer lists the modules where this script adds one`),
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
packages/core/src/${spec.name}: ${created.length} files created, ${edited.length} workspace edits made.

Left to do:
  1. Write the model in ${spec.entity}.ts, the terms and invariants in AGENTS.md, and the guide in docs/${spec.name}/.
  2. To import another module than the foundation (sql, party): allow it in .fallowrc.json's rule, and
     name it in the boundary in AGENTS.md.
  3. Add a changeset (vp exec changeset).
  4. vp run ci`);
