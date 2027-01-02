/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of the services as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as ImportJob from "../ImportJob.js";
import * as ImportJobs from "../ImportJobs.js";
import * as ImportMapping from "../ImportMapping.js";
import * as ImportMappings from "../ImportMappings.js";
import * as ImportReference from "../ImportReference.js";
import * as ImportReferences from "../ImportReferences.js";

const jobFields = ImportJob.ImportJob.fields;

/** What a list of imports may be filtered by. */
export const ListJobs = Api.listRequest({
  filter: {
    companyId: jobFields.companyId,
    importer: jobFields.importer,
    source: jobFields.source,
    status: jobFields.status,
  },
  range: {},
  sort: [],
});

const mappingFields = ImportMapping.ImportMapping.fields;

/** What a list of mappings may be filtered and sorted by. */
export const ListMappings = Api.listRequest({
  filter: { name: mappingFields.name, importer: mappingFields.importer },
  range: {},
  sort: ["name"],
});

const referenceFields = ImportReference.ImportReference.fields;

/** What a list of cross-references may be filtered by. */
export const ListReferences = Api.listRequest({
  filter: {
    scopeId: referenceFields.scopeId,
    importer: referenceFields.importer,
    source: referenceFields.source,
    key: referenceFields.key,
    entityKind: referenceFields.entityKind,
    entityId: referenceFields.entityId,
  },
  range: {},
  sort: [],
});

/** Runs a call of `ImportJobs` as the caller. */
export const withJobs = <A, E extends BizError.BizError, R>(
  call: (jobs: ImportJobs.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(ImportJobs.ImportJobs.use(call));

/** Runs a list of imports. */
export const findJobs = ({ query, page }: typeof ListJobs.Type) =>
  withJobs((jobs) => jobs.find(query, page));

/** Runs a call of `ImportMappings` as the caller. */
export const withMappings = <A, E extends BizError.BizError, R>(
  call: (mappings: ImportMappings.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(ImportMappings.ImportMappings.use(call));

/** Runs a list of mappings. */
export const findMappings = ({ query, page }: typeof ListMappings.Type) =>
  withMappings((mappings) => mappings.find(query, page));

/** Runs a list of cross-references. */
export const findReferences = ({ query, page }: typeof ListReferences.Type) =>
  Authorization.withCallerPrincipal(
    ImportReferences.ImportReferences.use((references) => references.find(query, page)),
  );
