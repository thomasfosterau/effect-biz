/** The repositories of imports: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportMapping from "@thomasfosterau/effect-biz/imports/ImportMapping";
import * as ImportReference from "@thomasfosterau/effect-biz/imports/ImportReference";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;

  return {
    mappings: yield* Repository.make({
      table: tables.mappings,
      entity: Entity.make(ImportMapping.ENTITY, ImportMapping.ImportMapping),
      filterable: { name: "text", importer: "text" },
      searchable: ["name"],
    }),
    jobs: yield* Repository.make({
      table: tables.jobs,
      entity: Entity.make(ImportJob.ENTITY, ImportJob.ImportJob),
      filterable: { companyId: "id", importer: "text", source: "text", status: "text" },
    }),
    problems: yield* Repository.make({
      table: tables.problems,
      entity: Entity.make("ImportProblem", ImportJob.Problem),
      filterable: { importJobId: "id", pass: "number", line: "number" },
    }),
    choices: yield* Repository.make({
      table: tables.choices,
      entity: Entity.make("ImportChoice", Internal.ChoiceRow),
      filterable: { importJobId: "id", line: "number" },
    }),
    references: yield* Repository.make({
      table: tables.references,
      entity: Entity.make(ImportReference.ENTITY, Internal.ReferenceRow),
      filterable: {
        scopeId: "id",
        importer: "text",
        source: "text",
        key: "text",
        entityKind: "text",
        entityId: "text",
      },
    }),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of imports over the host's database, by what they keep. */
export class ImportsStores extends Context.Service<ImportsStores, Repositories>()(
  "@effect-biz/orm/imports/internal/stores/ImportsStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(ImportsStores, make());
}
