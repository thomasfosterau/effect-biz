/**
 * Imports over `effect/rpc`: the same commands and queries as over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Importer from "./Importer.js";
import * as ImportJob from "./ImportJob.js";
import * as ImportMapping from "./ImportMapping.js";
import * as ImportReference from "./ImportReference.js";
import * as Internal from "./internal/api.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const jobId = { id: ImportJob.ImportJobId };

const mappingId = { id: ImportMapping.ImportMappingId };

/** Every command and query of `ImportJobs`, `ImportMappings` and `ImportReferences`. */
export const ImportsRpcs = RpcGroup.make(
  Rpc.make("importer.list", { success: Schema.Array(Importer.Description), error }),
  Rpc.make("job.start", {
    payload: ImportJob.StartInput,
    success: ImportJob.ImportJob,
    error,
  }),
  Rpc.make("job.get", { payload: jobId, success: ImportJob.ImportJob, error }),
  Rpc.make("job.list", {
    payload: Internal.ListJobs,
    success: Api.page(ImportJob.ImportJob),
    error,
  }),
  Rpc.make("job.check", {
    payload: { ...jobId, ...ImportJob.BatchInput.fields },
    success: ImportJob.ImportJob,
    error,
  }),
  Rpc.make("job.choose", {
    payload: { ...jobId, ...ImportJob.ChooseInput.fields },
    success: ImportJob.ImportJob,
    error,
  }),
  Rpc.make("job.commit", {
    payload: { ...jobId, ...ImportJob.CommitInput.fields },
    success: ImportJob.ImportJob,
    error,
  }),
  Rpc.make("job.cancel", { payload: jobId, success: ImportJob.ImportJob, error }),
  Rpc.make("job.problems", {
    payload: { ...jobId, page: Schema.optionalKey(Api.PageRequest) },
    success: Api.page(ImportJob.Problem),
    error,
  }),
  Rpc.make("mapping.create", {
    payload: ImportMapping.CreateInput,
    success: ImportMapping.ImportMapping,
    error,
  }),
  Rpc.make("mapping.get", { payload: mappingId, success: ImportMapping.ImportMapping, error }),
  Rpc.make("mapping.list", {
    payload: Internal.ListMappings,
    success: Api.page(ImportMapping.ImportMapping),
    error,
  }),
  Rpc.make("mapping.update", {
    payload: { ...mappingId, input: ImportMapping.UpdateInput, version },
    success: ImportMapping.ImportMapping,
    error,
  }),
  Rpc.make("mapping.archive", {
    payload: { ...mappingId, version },
    success: ImportMapping.ImportMapping,
    error,
  }),
  Rpc.make("mapping.restore", {
    payload: { ...mappingId, version },
    success: ImportMapping.ImportMapping,
    error,
  }),
  Rpc.make("reference.list", {
    payload: Internal.ListReferences,
    success: Api.page(ImportReference.ImportReference),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("imports.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link ImportsRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ImportsRpc from "@thomasfosterau/effect-biz/imports/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(ImportsRpc.ImportsRpcs).pipe(
 *   Layer.provide(ImportsRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ImportsRpc.ImportsRpcs.requests.has("imports.job.start")); // true
 * ```
 */
export const layer = ImportsRpcs.toLayer({
  "imports.importer.list": () => Internal.withJobs((jobs) => jobs.importers),
  "imports.job.start": (input) => Internal.withJobs((jobs) => jobs.start(input)),
  "imports.job.get": ({ id }) => Internal.withJobs((jobs) => jobs.get(id)),
  "imports.job.list": Internal.findJobs,
  "imports.job.check": ({ id, ...input }) => Internal.withJobs((jobs) => jobs.check(id, input)),
  "imports.job.choose": ({ id, ...input }) => Internal.withJobs((jobs) => jobs.choose(id, input)),
  "imports.job.commit": ({ id, ...input }) => Internal.withJobs((jobs) => jobs.commit(id, input)),
  "imports.job.cancel": ({ id }) => Internal.withJobs((jobs) => jobs.cancel(id)),
  "imports.job.problems": ({ id, page }) => Internal.withJobs((jobs) => jobs.problems(id, page)),
  "imports.mapping.create": (input) => Internal.withMappings((mappings) => mappings.create(input)),
  "imports.mapping.get": ({ id }) => Internal.withMappings((mappings) => mappings.get(id)),
  "imports.mapping.list": Internal.findMappings,
  "imports.mapping.update": ({ id, input, version: read }) =>
    Internal.withMappings((mappings) => mappings.update(id, input, read)),
  "imports.mapping.archive": ({ id, version: read }) =>
    Internal.withMappings((mappings) => mappings.archive(id, read)),
  "imports.mapping.restore": ({ id, version: read }) =>
    Internal.withMappings((mappings) => mappings.restore(id, read)),
  "imports.reference.list": Internal.findReferences,
});
