/** What `ImportMappings` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportMapping from "@thomasfosterau/effect-biz/imports/ImportMapping";
import * as ImportMappingEvent from "@thomasfosterau/effect-biz/imports/ImportMappingEvent";
import type * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportPlan from "@thomasfosterau/effect-biz/imports/ImportPlan";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ImportsStores } from "./stores.js";

/** What `ImportMappings` calls. */
export const mappings = Effect.fnUntraced(function* () {
  const { mappings: repository } = yield* ImportsStores;
  const importers = yield* Importer.Importers;
  const { transact, insert, change, generate, ...common } = lifecycle(yield* lifecycleTools, {
    entity: ImportMapping.ENTITY,
    repository,
    events: ImportMappingEvent,
    payload: ImportMappingEvent.payloadOf,
  });

  /** Refuses columns of fields that the importer does not have. */
  const check = ({
    importer,
    columns,
  }: Pick<ImportMapping.ImportMapping, "importer" | "columns">) =>
    Effect.flatMap(importers.get(importer), (known) =>
      Effect.fromResult(ImportPlan.checkColumns(known, columns)),
    );
  const implementation: ImportMappings.Implementation = {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      yield* check(input);
      const id = yield* generate(ImportMapping.ImportMappingId);
      const audit = yield* Audit.created;
      return yield* transact(insert(new ImportMapping.ImportMapping({ id, ...input, audit })));
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) => {
        const next = new ImportMapping.ImportMapping(patched(current, input));
        return Effect.as(check(next), next);
      }),
  };
  return implementation;
});
