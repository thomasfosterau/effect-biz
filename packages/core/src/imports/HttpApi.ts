/**
 * Imports over JSON:API: the files taken, what is wrong in them, the kept
 * mappings of their columns, and the cross-references that they leave.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link importsHandlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Importer from "./Importer.js";
import * as ImportJob from "./ImportJob.js";
import type * as ImportJobs from "./ImportJobs.js";
import * as ImportMapping from "./ImportMapping.js";
import type * as ImportMappings from "./ImportMappings.js";
import * as ImportReference from "./ImportReference.js";
import type * as ImportReferences from "./ImportReferences.js";
import * as Internal from "./internal/api.js";

const equality = Filter.able(["eq", "in"]);

/** An importer, whose id is its name. */
const ImporterResource = Resource.make("importers", {
  id: Importer.Name,
  attributes: Struct.omit(Importer.Description.fields, ["name"]),
});

const importerResourceOf = ({ name, ...attributes }: Importer.Description) => ({
  type: "importers" as const,
  id: name,
  attributes,
});

const jobFields = ImportJob.ImportJob.fields;

const JobResource = Resource.make("import-jobs", {
  id: ImportJob.ImportJobId,
  attributes: {
    ...Struct.omit(jobFields, ["id", "audit"]),
    companyId: jobFields.companyId.pipe(equality),
    importer: jobFields.importer.pipe(equality),
    source: jobFields.source.pipe(equality),
    status: jobFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const jobResourceOf = (job: ImportJob.ImportJob) => ({
  type: "import-jobs" as const,
  id: job.id,
  attributes: Struct.omit(job, ["id", "audit"]),
  meta: JsonApi.metaOf(job),
});

const JobDocument = [
  MediaType.asJsonApi(JobResource.document().annotate({ identifier: "ImportJobDocument" }), 200),
] as const;

const jobQuery = JsonApiQuery.schema(JobResource, { filter: true, page: JsonApi.page });

const ProblemResource = Resource.make("import-problems", {
  id: ImportJob.ProblemId,
  attributes: Struct.omit(ImportJob.Problem.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const problemResourceOf = (problem: ImportJob.Problem) => ({
  type: "import-problems" as const,
  id: problem.id,
  attributes: Struct.omit(problem, ["id", "audit"]),
  meta: JsonApi.metaOf(problem),
});

const problemQuery = JsonApiQuery.schema(ProblemResource, { page: JsonApi.page });

const mappingFields = ImportMapping.ImportMapping.fields;

const MappingResource = Resource.make("import-mappings", {
  id: ImportMapping.ImportMappingId,
  attributes: {
    ...Struct.omit(mappingFields, ["id", "audit"]),
    name: mappingFields.name.pipe(equality),
    importer: mappingFields.importer.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const mappingResourceOf = (mapping: ImportMapping.ImportMapping) => ({
  type: "import-mappings" as const,
  id: mapping.id,
  attributes: Struct.omit(mapping, ["id", "audit"]),
  meta: JsonApi.metaOf(mapping),
});

const MappingDocument = [
  MediaType.asJsonApi(
    MappingResource.document().annotate({ identifier: "ImportMappingDocument" }),
    200,
  ),
] as const;

const mappingQuery = JsonApiQuery.schema(MappingResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

const referenceFields = ImportReference.ImportReference.fields;

const ReferenceResource = Resource.make("import-references", {
  id: ImportReference.ImportReferenceId,
  attributes: {
    scopeId: referenceFields.scopeId.pipe(equality),
    importer: referenceFields.importer.pipe(equality),
    source: referenceFields.source.pipe(equality),
    key: referenceFields.key.pipe(equality),
    entityKind: referenceFields.entityKind.pipe(equality),
    entityId: referenceFields.entityId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const referenceResourceOf = (reference: ImportReference.ImportReference) => ({
  type: "import-references" as const,
  id: reference.id,
  attributes: Struct.omit(reference, ["id", "audit"]),
  meta: JsonApi.metaOf(reference),
});

const referenceQuery = JsonApiQuery.schema(ReferenceResource, {
  filter: true,
  page: JsonApi.page,
});

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `ImportJobs`, `ImportMappings` and `ImportReferences`. */
export const ImportsGroup = Group.make("imports")
  .add(
    Endpoint.list(ImporterResource, { identifier: "importer.list" }),
    Endpoint.create(JobResource, {
      identifier: "job.start",
      payload: JsonApi.createPayload("import-jobs", ImportJob.StartInput),
      idempotency: true,
      error: changeErrors,
    }),
    Endpoint.get(JobResource, { identifier: "job.get", error: JsonApi.NotFound }),
    Endpoint.list(JobResource, {
      identifier: "job.list",
      query: jobQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(JobResource, "job.check", {
      path: "/import-jobs/:id/check",
      payload: JsonApi.actionPayload(ImportJob.BatchInput.fields),
      success: JobDocument,
      error: changeErrors,
    }),
    Endpoint.action(JobResource, "job.choose", {
      path: "/import-jobs/:id/choose",
      payload: JsonApi.actionPayload(ImportJob.ChooseInput.fields),
      success: JobDocument,
      error: changeErrors,
    }),
    Endpoint.action(JobResource, "job.commit", {
      path: "/import-jobs/:id/commit",
      payload: JsonApi.actionPayload(ImportJob.CommitInput.fields),
      success: JobDocument,
      error: changeErrors,
    }),
    Endpoint.action(JobResource, "job.cancel", {
      path: "/import-jobs/:id/cancel",
      success: JobDocument,
      error: changeErrors,
    }),
    Endpoint.list(ProblemResource, {
      identifier: "job.problems",
      path: "/import-jobs/:id/problems",
      params: { id: ImportJob.ImportJobId },
      query: problemQuery,
      error: [JsonApi.NotFound, JsonApi.InvalidQuery],
    }),
    Endpoint.create(MappingResource, {
      identifier: "mapping.create",
      payload: JsonApi.createPayload("import-mappings", ImportMapping.CreateInput),
      idempotency: true,
      error: changeErrors,
    }),
    Endpoint.get(MappingResource, { identifier: "mapping.get", error: JsonApi.NotFound }),
    Endpoint.list(MappingResource, {
      identifier: "mapping.list",
      query: mappingQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(MappingResource, {
      identifier: "mapping.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("import-mappings"),
          id: ImportMapping.ImportMappingId,
          attributes: ImportMapping.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(MappingResource, "mapping.archive", {
      path: "/import-mappings/:id/archive",
      payload: JsonApi.VersionPayload,
      success: MappingDocument,
      error: changeErrors,
    }),
    Endpoint.action(MappingResource, "mapping.restore", {
      path: "/import-mappings/:id/restore",
      payload: JsonApi.VersionPayload,
      success: MappingDocument,
      error: changeErrors,
    }),
    Endpoint.list(ReferenceResource, {
      identifier: "reference.list",
      query: referenceQuery,
      error: JsonApi.InvalidQuery,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const jobDocument = Effect.map((job: ImportJob.ImportJob) => Handlers.data(jobResourceOf(job)));

const mappingDocument = Effect.map((mapping: ImportMapping.ImportMapping) =>
  Handlers.data(mappingResourceOf(mapping)),
);

/**
 * The handlers of {@link ImportsGroup}, for the host to implement the group
 * with in its own API. A file is in the body of a request, so the host's
 * limit on those is also one on files.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ImportsHttpApi from "@thomasfosterau/effect-biz/imports/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(ImportsHttpApi.ImportsGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const ImportsLive = HttpApiBuilder.group(HostApi, "imports", (handlers) =>
 *   handlers.handleAll(ImportsHttpApi.importsHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/import-jobs"]?.post?.operationId); // "imports.job.start"
 * ```
 */
export const importsHandlers: JsonApi.HandlersOf<
  typeof ImportsGroup,
  | ImportJobs.ImportJobs
  | ImportMappings.ImportMappings
  | ImportReferences.ImportReferences
  | Api.CallerServices
> = {
  "importer.list": () =>
    Effect.map(
      Internal.withJobs((jobs) => jobs.importers),
      (importers) => Handlers.collection(Array.map(importers, importerResourceOf)),
    ),
  "job.start": ({ payload }) =>
    Internal.withJobs((jobs) => jobs.start(payload.data.attributes)).pipe(jobDocument),
  "job.get": ({ params }) => Internal.withJobs((jobs) => jobs.get(params.id)).pipe(jobDocument),
  "job.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListJobs, query);
      const page = yield* Internal.findJobs(request);

      return JsonApi.collectionOf(
        page,
        jobResourceOf,
        "/import-jobs",
        JsonApiQuery.canonicalPairs(jobQuery)(query),
      );
    }),
  "job.check": ({ params, payload: { meta } }) =>
    Internal.withJobs((jobs) => jobs.check(params.id, meta)).pipe(jobDocument),
  "job.choose": ({ params, payload: { meta } }) =>
    Internal.withJobs((jobs) => jobs.choose(params.id, meta)).pipe(jobDocument),
  "job.commit": ({ params, payload: { meta } }) =>
    Internal.withJobs((jobs) => jobs.commit(params.id, meta)).pipe(jobDocument),
  "job.cancel": ({ params }) =>
    Internal.withJobs((jobs) => jobs.cancel(params.id)).pipe(jobDocument),
  "job.problems": ({ params, query }) =>
    Effect.map(
      Internal.withJobs((jobs) => jobs.problems(params.id, JsonApi.pageRequestOf(query))),
      (page) =>
        JsonApi.collectionOf(
          page,
          problemResourceOf,
          `/import-jobs/${params.id}/problems`,
          JsonApiQuery.canonicalPairs(problemQuery)(query),
        ),
    ),
  "mapping.create": ({ payload }) =>
    Internal.withMappings((mappings) => mappings.create(payload.data.attributes)).pipe(
      mappingDocument,
    ),
  "mapping.get": ({ params }) =>
    Internal.withMappings((mappings) => mappings.get(params.id)).pipe(mappingDocument),
  "mapping.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListMappings, query);
      const page = yield* Internal.findMappings(request);

      return JsonApi.collectionOf(
        page,
        mappingResourceOf,
        "/import-mappings",
        JsonApiQuery.canonicalPairs(mappingQuery)(query),
      );
    }),
  "mapping.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withMappings((mappings) =>
        mappings.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(mappingDocument),
  "mapping.archive": ({ params, payload: { meta } }) =>
    Internal.withMappings((mappings) => mappings.archive(params.id, meta.version)).pipe(
      mappingDocument,
    ),
  "mapping.restore": ({ params, payload: { meta } }) =>
    Internal.withMappings((mappings) => mappings.restore(params.id, meta.version)).pipe(
      mappingDocument,
    ),
  "reference.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListReferences, query);
      const page = yield* Internal.findReferences(request);

      return JsonApi.collectionOf(
        page,
        referenceResourceOf,
        "/import-references",
        JsonApiQuery.canonicalPairs(referenceQuery)(query),
      );
    }),
};
