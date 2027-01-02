/**
 * Creates a domain module: in core (`packages/core/src/<name>/`) one entity, its
 * events and the service that providers implement, in effect-biz-orm
 * (`packages/orm/src/<name>/`) the provider that stores it, a test of each, their
 * guides, and every workspace edit that docs/CONTRIBUTING.md's "Adding a module"
 * lists.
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
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";

const USAGE = 'usage: node scripts/new-module.ts <name> "<description>" [--entity <Entity>]';
const SCOPE = "@thomasfosterau/effect-biz";
const ORM = "@thomasfosterau/effect-biz-orm";
/** Directories of core, or of its guides, that are no domain module. */
const RESERVED = /^(au|cloudflare|core|internal|orm|payments|stripe|templates)$/;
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
const camel = String.uncapitalize;

/** `work-order` for `WorkOrder`. */
const kebab = (entity: string): string => entity.replace(/(?<=[a-z])(?=[A-Z])/g, "-").toLowerCase();

/** `work order` for `WorkOrder`. */
const words = (entity: string): string => kebab(entity).replaceAll("-", " ");

/** `FieldService` for `field-service`. */
const pascal = (name: string): string => name.split("-").map(String.capitalize).join("");

/** `WorkOrders` for `WorkOrder`: the service of an entity. */
const plural = (entity: string): string =>
  /[^aeiou]y$/.test(entity)
    ? entity.replace(/y$/, "ies")
    : `${entity}${/(s|x|z|ch|sh)$/.test(entity) ? "es" : "s"}`;

const readSpec = (): Spec => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { entity: { type: "string" } },
  });
  const [name = "", description = "", ...rest] = positionals;
  if (String.isEmpty(description.trim()) || Array.isReadonlyArrayNonEmpty(rest)) return fail(USAGE);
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

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. \`packages/orm/src/${name}/\` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (\`packages/core/src/*.ts\`) and effect-auth, an optional peer of core that this module needs.

## Invariants

- **\`make\` validates and authorises**, and a provider does neither.
- **An event carries ids**, never a name or other personal data.

## Terms

- **${String.capitalize(words(entity))}** — to define.
`;

/** What the guides' example does: it knows nothing of who keeps what it makes. */
const program = ({ entity }: Spec): string => `const add = Effect.gen(function* () {
  const ${camel(plural(entity))} = yield* ${plural(entity)}.${plural(entity)};
  const { id } = yield* ${camel(plural(entity))}.create({ name: "Example" });
  yield* ${camel(plural(entity))}.update(id, { name: "Another example" });
  const { items } = yield* ${camel(plural(entity))}.find({ search: "another" });
  return items.length;
});`;

const guide = (spec: Spec): string => `# ${String.capitalize(words(spec.name))}

${spec.description}.

Every command and read is authorised by effect-auth's \`Authorizer\`: install \`@thomasfosterau/effect-auth\`, an optional peer of the package.

## Example

\`\`\`ts
import { Effect } from "effect";
import * as ${plural(spec.entity)} from "${SCOPE}/${spec.name}/${plural(spec.entity)}";

export ${program(spec)}

console.log(Effect.isEffect(add)); // true
\`\`\`

It says nothing of who keeps them. The host provides that:

- **In your own database.** \`${ORM}\` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/${spec.name}.md) runs this same program.
- **Somewhere else.** Each service has a \`make\` that takes what a provider does ([Providers](../core/providers.md)).

## Entry points

| Subpath | Purpose |
| --- | --- |
| \`./${spec.name}/${spec.entity}\` | The \`${spec.entity}\` entity. |
| \`./${spec.name}/${spec.entity}Event\` | The domain events its commands record. |
| \`./${spec.name}/${plural(spec.entity)}\` | The service, its actions, and the \`make\` and \`Implementation\` of a provider. |
`;

const storageGuide = (
  spec: Spec,
): string => `# ${String.capitalize(words(spec.name))}, in your database

\`${ORM}/${spec.name}/${pascal(spec.name)}\` is a provider of [${words(spec.name)}](../${spec.name}/README.md): it keeps it in Postgres, SQLite or Cloudflare D1.

Install \`@thomasfosterau/effect-auth\` too, an optional peer of the package.

## Example

\`${pascal(spec.name)}.layer\` provides its services, over the tables that \`${pascal(spec.name)}.module\` makes. \`add\` is the module's own example, which knows nothing of either:

\`\`\`ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "${SCOPE}/Authorization";
import * as EventRecorder from "${SCOPE}/EventRecorder";
import * as Id from "${SCOPE}/Id";
import * as Tenancy from "${SCOPE}/Tenancy";
import * as ${plural(spec.entity)} from "${SCOPE}/${spec.name}/${plural(spec.entity)}";
import * as Foundation from "${ORM}/sql/Foundation";
import * as Migrator from "${ORM}/sql/Migrator";
import * as SqlOutbox from "${ORM}/sql/SqlOutbox";
import * as SqlUnitOfWork from "${ORM}/sql/SqlUnitOfWork";
import * as Testing from "${ORM}/sql/Testing";
import * as ${pascal(spec.name)} from "${ORM}/${spec.name}/${pascal(spec.name)}";

${program(spec)}

const layer = ${pascal(spec.name)}.layer.pipe(
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  Migrator.run([Foundation.module, ${pascal(spec.name)}.module]).pipe(
    Effect.andThen(add),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // 1
\`\`\`

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).
`;

const index = ({ description, entity }: Spec): string => `/**
 * ${description}.
 *
 * @module
 */

export * as ${entity} from "./${entity}.js";
export * as ${entity}Event from "./${entity}Event.js";
export * as ${plural(entity)} from "./${plural(entity)}.js";
`;

const entityModule = ({ name, entity }: Spec): string => `/**
 * The ${words(entity)} model.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Schema from "effect/Schema";

/** The kind of entity a ${words(entity)} is: what errors, events and policies name. */
export const ENTITY = "${entity}";

/** The id of a ${words(entity)}. */
export const ${entity}Id = Id.make("${entity}Id");

/** The id of a ${words(entity)}. */
export type ${entity}Id = typeof ${entity}Id.Type;

/** What people call a ${words(entity)}. */
export const Name = Schema.Trimmed.check(Schema.isNonEmpty());

/** What people call a ${words(entity)}. */
export type Name = typeof Name.Type;

/** A ${words(entity)}. */
export class ${entity} extends Schema.Class<${entity}, { readonly brand: unique symbol }>("@effect-biz/${name}/${entity}/${entity}")({
  /** Its id. */
  id: ${entity}Id,
  /** What people call it. */
  name: Name,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new ${words(entity)} is made of. */
export const CreateInput = Schema.Struct({
  /** What people call it. */
  name: Name,
});

/** What a new ${words(entity)} is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a ${words(entity)}; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
});

/** What to change of a ${words(entity)}. */
export type UpdateInput = typeof UpdateInput.Type;
`;

const eventModule = ({ name, entity }: Spec): string => {
  const type = `${name}.${kebab(entity)}`;
  const event = (tag: string): string => `/** A ${words(entity)} was ${tag.toLowerCase()}. */
export const ${tag} = DomainEvent.make("${type}.${tag.toLowerCase()}", Payload);
`;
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

/** What every event of a ${words(entity)} carries. */
export const Payload = Schema.Struct({
  /** The ${words(entity)}. */
  ${camel(entity)}Id: ${entity}.${entity}Id,
});

/** What every event of a ${words(entity)} carries. */
export type Payload = typeof Payload.Type;

/** The payload of a ${words(entity)}'s events. */
export const payloadOf = ({ id }: Pick<${entity}.${entity}, "id">): Payload => ({
  ${camel(entity)}Id: id,
});

/**
 * A ${words(entity)} was created.
 *
 * @example
 * \`\`\`ts
 * import * as ${entity}Event from "${SCOPE}/${name}/${entity}Event";
 *
 * console.log(${entity}Event.Created.type, ${entity}Event.Created.version); // "${type}.created" 1
 * \`\`\`
 */
export const Created = DomainEvent.make("${type}.created", Payload);

${["Updated", "Archived", "Restored"].map(event).join("\n")}
/** Every event of this module, for \`AuditTrail.subscriber\`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
`;
};

const serviceModule = ({ name, entity }: Spec): string => {
  const service = plural(entity);
  return `/**
 * The ${words(entity)} service, which a provider implements.
 *
 * See {@link ${service}} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ${entity} from "./${entity}.js";

/** What a caller may do with ${words(service)}. */
export type { Verb };

/** The actions this service authorises, on \`${entity}::"<id>"\`, for the host's \`AuthorizationModel\`. */
export const actions: Authorization.Catalogue<"${kebab(entity)}", Verb> = Authorization.catalogue({
  resource: "${kebab(entity)}",
  entityType: ${entity}.ENTITY,
  verbs,
});

/** The ${words(entity)} service's methods. */
export interface Service extends Crud<${entity}.${entity}, ${entity}.${entity}Id> {
  /** Creates a ${words(entity)}. */
  readonly create: (
    input: ${entity}.CreateInput,
  ) => Effect.Effect<${entity}.${entity}, CommandError, CallContext>;
  /** Changes a ${words(entity)}. */
  readonly update: (
    id: ${entity}.${entity}Id,
    input: ${entity}.UpdateInput,
    version?: number,
  ) => Effect.Effect<${entity}.${entity}, CommandError, CallContext>;
}

/**
 * The {@link ${service}} service.
 *
 * @example
 * \`\`\`ts
 * import * as ${service} from "${SCOPE}/${name}/${service}";
 *
 * console.log(${service}.actions.action("create")); // "${kebab(entity)}:create"
 * \`\`\`
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ${service} extends Context.Service<${service}, Service>()(
  "@effect-biz/${name}/${service}/${service}",
) {}

/** What a provider writes of {@link ${service}}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("${service}.create")(function* (raw) {
        const input = yield* validated(${entity}.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("${service}.update")(function* (id, raw, version) {
        const input = yield* validated(${entity}.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("${service}.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("${service}.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("${service}.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("${service}.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
`;
};

const serviceTest = ({ name, entity }: Spec): string => {
  const service = plural(entity);
  return `/** Unit: what core promises of the service, whatever provider is beneath it. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as ${service} from "../../src/${name}/${service}.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues: [${service}.actions] }),
  }),
);

const services = Layer.effect(
  ${service}.${service},
  Effect.flatMap(implementationOf<${service}.Implementation>("${service}"), ${service}.make),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const create = (user: string, given: string) =>
  ${service}.${service}.use((service) => service.create({ name: given })).pipe(
    Authorization.withActor(),
    Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  );

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(services, { buildPerTest: true })("${service} over any provider", (it) => {
  it.effect("asks the provider for a caller who may", () =>
    Effect.gen(function* () {
      yield* create("ana", "Example");
      expect(yield* asked).toEqual(["${service}.create"]);
    }),
  );

  it.effect("asks it for nothing when the caller may not, or the input is no good", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(create("lee", "Example")))._tag).toBe("Forbidden");
      expect((yield* Effect.flip(create("ana", "")))._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );
});
`;
};

// ---------------------------------------------------------------------------
// The provider that stores it, in effect-biz-orm
// ---------------------------------------------------------------------------

const tablesModule = ({ name, entity }: Spec): string => {
  const table = camel(plural(entity));
  const prefix = name.replaceAll("-", "_");
  const rows = kebab(plural(entity)).replaceAll("-", "_");
  return `/** The tables of ${words(name)}, declared once. */

import * as ${entity} from "${SCOPE}/${name}/${entity}";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const ${table} = declare.entity("${prefix === rows ? rows : `${prefix}_${rows}`}", ${entity}.${entity}Id, {
    name: declare.text(${entity}.Name),
  });
  return { ${table}, indexes: declare.findIndexes(${table}, { name: "text" }) };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "${name}",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_${prefix}",
      declared: Effect.map(tables, ({ ${table}, indexes }) => [${table}, ...indexes]),
    },
  ],
});
`;
};

const implementationModule = ({ name, entity }: Spec): string => {
  const service = plural(entity);
  const table = camel(service);
  return `/** What \`${service}\` does, over its table. */

import * as Audit from "${SCOPE}/Audit";
import * as Entity from "${SCOPE}/Entity";
import * as ${entity} from "${SCOPE}/${name}/${entity}";
import * as ${entity}Event from "${SCOPE}/${name}/${entity}Event";
import type * as ${service} from "${SCOPE}/${name}/${service}";
import { lifecycle, lifecycleTools, patched } from "${SCOPE}/ProviderInternal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

/** What \`${service}\` calls. */
export const ${table} = Effect.fnUntraced(function* () {
  const repository = yield* Repository.make({
    table: (yield* tables).${table},
    entity: Entity.make(${entity}.ENTITY, ${entity}.${entity}),
    filterable: { name: "text" },
    searchable: ["name"],
  });
  const { transact, insert, change, generate, ...common } = lifecycle(yield* lifecycleTools, {
    entity: ${entity}.ENTITY,
    repository,
    events: ${entity}Event,
    payload: ${entity}Event.payloadOf,
  });
  const implementation: ${service}.Implementation = {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(${entity}.${entity}Id);
      const audit = yield* Audit.created;
      return yield* transact(insert(new ${entity}.${entity}({ id, ...input, audit })));
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new ${entity}.${entity}(patched(current, input))),
      ),
  };

  return implementation;
});
`;
};

const providerModule = ({ name, entity }: Spec): string => {
  const service = plural(entity);
  const provider = pascal(name);
  return `/**
 * ${String.capitalize(words(name))} that is kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of \`${SCOPE}/${name}\`.
 *
 * {@link module} is the tables, for the host's \`Migrator.run\`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as EventRecorder from "${SCOPE}/EventRecorder";
import * as ${service} from "${SCOPE}/${name}/${service}";
import type * as Id from "${SCOPE}/Id";
import type * as UnitOfWork from "${SCOPE}/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { ${camel(service)} } from "./internal/${camel(service)}.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = ${service}.${service};

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Id.IdGenerator;

/** The module's tables, for \`Migrator.run\`: list it with \`Foundation.module\`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * \`\`\`ts
 * import { Effect, Layer } from "effect";
 * import * as ${provider} from "${ORM}/${name}/${provider}";
 * import * as Foundation from "${ORM}/sql/Foundation";
 * import * as Migrator from "${ORM}/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, ${provider}.module]);
 *
 * console.log(${provider}.module.name, Layer.isLayer(${provider}.layer), Effect.isEffect(migrate));
 * // "${name}" true true
 * \`\`\`
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effect(
  ${service}.${service},
  Effect.flatMap(${camel(service)}(), ${service}.make),
);
`;
};

const providerSuite = ({ name, entity }: Spec): string => {
  const service = plural(entity);
  const provider = pascal(name);
  return `import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "${SCOPE}/Audit";
import * as Authorization from "${SCOPE}/Authorization";
import * as EventRecorder from "${SCOPE}/EventRecorder";
import * as ${service} from "${SCOPE}/${name}/${service}";
import * as Id from "${SCOPE}/Id";
import * as Tenancy from "${SCOPE}/Tenancy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";
import * as ${provider} from "../../src/${name}/${provider}.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import type { Database, On } from "../databases.ts";

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  ${provider}.layer.pipe(
    Layer.provide([
      EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
      Authorization.layerPermissive,
    ]),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, ${provider}.module]))),
    ),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

/** Every rule of stored ${words(plural(entity))}, on one database. */
export const ${camel(provider)}Suite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(\`${words(plural(entity))}, \${name}\`, (it) => {
    it.effect("keeps one through its life, and refuses a change to what has changed since", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const ${camel(service)} = yield* ${service}.${service};
        const { id, audit } = yield* ${camel(service)}.create({ name: "First" });
        yield* ${camel(service)}.update(id, { name: "Renamed" }, audit.version);
        const stale = yield* Effect.flip(${camel(service)}.update(id, { name: "Late" }, audit.version));
        expect(stale._tag).toBe("ConcurrencyConflict");
        expect(Audit.isArchived(yield* ${camel(service)}.archive(id))).toBe(true);
        expect((yield* ${camel(service)}.find({ search: "renamed" })).items).toEqual([]);
        yield* ${camel(service)}.restore(id);
        expect((yield* ${camel(service)}.find({ search: "renamed" })).items).toHaveLength(1);
      }).pipe(
        Authorization.withActor(),
        Auth.System.provide("test"),
        Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
      ),
    );
  });
`;
};

/** A test file that runs the suite on some of `databases.ts`, whose guard refuses SQL that could reach another tenant. */
const providerTest = (
  { name, entity }: Spec,
  on: string,
  databases: ReadonlyArray<string>,
): string => {
  const suite = `${camel(pascal(name))}Suite`;
  return `/** Integration: stored ${words(plural(entity))}, on ${on}. */
import { ${databases.join(", ")} } from "../databases.ts";
import { ${suite} } from "./suite.ts";

${databases.map((database) => `${suite}(${database});`).join("\n")}
`;
};

/** Every file the module starts with, by its path from the workspace root. */
const filesOf = (spec: Spec): ReadonlyArray<readonly [string, string]> => {
  const { name, entity } = spec;
  const directory = `packages/core/src/${name}`;
  const storage = `packages/orm/src/${name}`;
  const service = plural(entity);
  return [
    [`${directory}/AGENTS.md`, agents(spec)],
    [`${directory}/CLAUDE.md`, "@AGENTS.md\n"],
    [`${directory}/index.ts`, index(spec)],
    [`${directory}/${entity}.ts`, entityModule(spec)],
    [`${directory}/${entity}Event.ts`, eventModule(spec)],
    [`${directory}/${service}.ts`, serviceModule(spec)],
    [`packages/core/tests/${name}/${service}.test.ts`, serviceTest(spec)],
    [`docs/${name}/README.md`, guide(spec)],
    [`${storage}/${pascal(name)}.ts`, providerModule(spec)],
    [`${storage}/internal/tables.ts`, tablesModule(spec)],
    [`${storage}/internal/${camel(service)}.ts`, implementationModule(spec)],
    [`packages/orm/tests/${name}/suite.ts`, providerSuite(spec)],
    [
      `packages/orm/tests/${name}/${pascal(name)}.test.ts`,
      providerTest(spec, "SQLite and D1's batch commit", ["sqlite", "batch"]),
    ],
    [
      `packages/orm/tests/${name}/${pascal(name)}.postgres.test.ts`,
      providerTest(spec, "Postgres", ["postgres"]),
    ],
    [`docs/orm/${name}.md`, storageGuide(spec)],
  ];
};

// ---------------------------------------------------------------------------
// The workspace's lists of modules
// ---------------------------------------------------------------------------

/** One edit: the text of a workspace file with this module in it. */
interface Edit {
  readonly file: string;
  /** What the file holds once the edit is made. */
  readonly has: string | RegExp;
  readonly apply: (text: string) => Option.Option<string>;
}

/** Adds an entry to one of `.fallowrc.json`'s lists, which are sorted by `key` so that two new modules seldom meet. */
const intoSorted =
  (key: "name" | "from", name: string, entry: string) =>
  (text: string): Option.Option<string> => {
    const siblings = Array.fromIterable(
      text.matchAll(new RegExp(`^ {6}\\{\\s*"${key}": "([a-z-]+)"`, "gm")),
    );
    return Option.map(
      Array.findFirst(siblings, ([, sibling]) => sibling !== undefined && sibling > name),
      ({ index: at }) => `${text.slice(0, at)}      ${entry},\n${text.slice(at)}`,
    );
  };

/** Adds a module to the sorted list of those that `packages/orm` stores. */
const intoStored =
  (name: string) =>
  (text: string): Option.Option<string> =>
    replacing(/"from": "orm",\s*"allow": \[[^\]]*\]/, (rule) => {
      // After the words `from`, `orm` and `allow`.
      const names = Array.drop(Array.fromIterable(rule.match(/"[a-z-]+"/g) ?? []), 3);
      const sorted = Array.sort([...names, `"${name}"`], Order.String);
      return `"from": "orm", "allow": [${sorted.join(", ")}]`;
    })(text);

/** Replaces the first match of `pattern`. */
const replacing =
  (pattern: RegExp, by: (match: string) => string) =>
  (text: string): Option.Option<string> =>
    pattern.test(text) ? Option.some(text.replace(pattern, (match) => by(match))) : Option.none();

/** `package.json`'s lines for some files of a directory, which `vp fmt` lays out. */
const exportsOf = (name: string, files: ReadonlyArray<string>): string =>
  files
    .map((file) => {
      const key = file === "index" ? `./${name}` : `./${name}/${file}`;
      const dist = `./dist/${name}/${file}`;
      return `    "${key}": {\n      "types": "${dist}.d.ts",\n      "default": "${dist}.js"\n    },\n`;
    })
    .join("");

const editsOf = (spec: Spec): ReadonlyArray<Edit> => {
  const { name, description, entity } = spec;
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
      apply: replacing(
        / {4}"\.\/[a-z][a-z-]*": \{\n/,
        (first) =>
          `${exportsOf(name, ["index", entity, `${entity}Event`, plural(entity)])}${first}`,
      ),
    },
    {
      file: "packages/orm/package.json",
      has: `"./${name}/${pascal(name)}": {`,
      apply: replacing(
        / {4}"\.\/[a-z][a-z-]*\/[A-Za-z]+": \{\n/,
        (first) => `${exportsOf(name, [pascal(name)])}${first}`,
      ),
    },
    {
      file: "packages/orm/README.md",
      has: `| \`./${name}/${pascal(name)}\``,
      apply: replacing(
        /(\n\| `\.\/.*)+/,
        (rows) =>
          `${rows}\n| \`./${name}/${pascal(name)}\` | [${String.capitalize(words(name))}](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/${name}.md): its services, and the migrations of its tables |`,
      ),
    },
    {
      file: ".fallowrc.json",
      has: new RegExp(`"from": "orm",[^}]*"${name}"`),
      apply: intoStored(name),
    },
    {
      file: ".fallowrc.json",
      has: `"packages/core/src/${name}/**"`,
      apply: intoSorted(
        "name",
        name,
        `{ "name": "${name}", "patterns": ["packages/core/src/${name}/**"] }`,
      ),
    },
    {
      file: ".fallowrc.json",
      has: `{ "from": "${name}",`,
      apply: intoSorted("from", name, `{ "from": "${name}", "allow": ["foundation"] }`),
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
  if (Predicate.isString(has) ? text.includes(has) : has.test(text)) return [];
  return Option.match(apply(text), {
    onNone: () => fail(`${file} no longer lists the modules where this script adds one`),
    onSome: (next) => [write(file, next)],
  });
});

// The templates' line breaks depend on the names in them.
const touched = Array.dedupe([...created, ...edited]);
if (Array.isReadonlyArrayNonEmpty(touched)) {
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
  2. Store what you add in packages/orm/src/${spec.name}/, whose first migration may change until it is
     released. Then hold its SQL in a test (tests/migrating.ts), and run its suites on Postgres too.
  3. To import another module than the foundation (party): allow it in .fallowrc.json's rule, and
     name it in the boundary in AGENTS.md. Nothing in core imports what stores it.
  4. Add a changeset (vp exec changeset).
  5. vp run ci`);
