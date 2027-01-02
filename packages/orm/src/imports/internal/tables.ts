/** The tables of imports, declared once. */

import * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportMapping from "@thomasfosterau/effect-biz/imports/ImportMapping";
import * as ImportReference from "@thomasfosterau/effect-biz/imports/ImportReference";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** A cross-reference as it is kept: with the digest of the row it was last saved from. */
export class ReferenceRow extends Schema.Class<ReferenceRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/imports/internal/tables/ReferenceRow",
)({
  ...ImportReference.ImportReference.fields,
  /** The SHA-256 of what the row said, which tells a row that changed from one that did not. */
  digest: Schema.String,
}) {}

const declareMappings = (declare: Tables.Declare) => {
  const { fields } = ImportMapping.ImportMapping;
  const mappings = declare.entity("imports_mappings", ImportMapping.ImportMappingId, {
    name: declare.text(fields.name),
    importer: declare.text(fields.importer),
    columns: declare.json(fields.columns),
  });
  return { mappings, indexes: declare.findIndexes(mappings, { name: "text", importer: "text" }) };
};

const declareJobs = (declare: Tables.Declare) => {
  const { fields } = ImportJob.ImportJob;
  const jobs = declare.entity("imports_jobs", ImportJob.ImportJobId, {
    companyId: declare.id(Tenancy.CompanyId),
    importer: declare.text(fields.importer),
    source: declare.text(fields.source),
    fileName: declare.text(fields.fileName),
    delimiter: declare.text(fields.delimiter),
    columns: declare.json(fields.columns),
    onChange: declare.text(fields.onChange),
    status: declare.text(fields.status),
    pass: declare.integer(fields.pass),
    rows: declare.integer(fields.rows).named("row_count"),
    done: declare.integer(fields.done),
    counts: declare.json(fields.counts),
  });
  return { jobs, indexes: declare.findIndexes(jobs, { companyId: "id" }) };
};

const declareProblems = (declare: Tables.Declare) => {
  const { fields } = ImportJob.Problem;
  const problems = declare.entity("imports_problems", ImportJob.ProblemId, {
    importJobId: declare.id(ImportJob.ImportJobId),
    pass: declare.integer(fields.pass),
    line: declare.integer(fields.line),
    column: declare.text(Schema.String).nullable().named("column_name"),
    field: declare.text(Schema.String).nullable(),
    code: declare.text(fields.code),
    message: declare.text(fields.message),
  });
  return {
    problems,
    indexes: [
      declare.index(problems, "job_idx", [
        problems.tenantId,
        problems.importJobId,
        problems.pass,
        problems.line,
        problems.id,
      ]),
    ],
  };
};

const declareReferences = (declare: Tables.Declare) => {
  const { fields } = ReferenceRow;
  const references = declare.entity("imports_references", ImportReference.ImportReferenceId, {
    scopeId: declare.id(ImportReference.ImportScopeId),
    importer: declare.text(fields.importer),
    source: declare.text(fields.source),
    key: declare.text(fields.key).named("source_key"),
    entityKind: declare.text(fields.entityKind),
    entityId: declare.text(fields.entityId),
    digest: declare.text(fields.digest),
  });
  const { tenantId, scopeId, importer, source, key } = references;
  return {
    references,
    indexes: [
      ...declare.findIndexes(references, { entityId: "text" }),
      // What keeps two imports at once from saving one record twice.
      declare.index(references, "source_key", [tenantId, scopeId, importer, source, key], {
        unique: true,
      }),
    ],
  };
};

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const { mappings, indexes: ofMappings } = declareMappings(declare);
  const { jobs, indexes: ofJobs } = declareJobs(declare);
  const { problems, indexes: ofProblems } = declareProblems(declare);
  const { references, indexes: ofReferences } = declareReferences(declare);
  return {
    mappings,
    jobs,
    problems,
    references,
    indexes: [...ofMappings, ...ofJobs, ...ofProblems, ...ofReferences],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "imports",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_imports",
      declared: Effect.map(tables, ({ mappings, jobs, problems, references, indexes }) => [
        mappings,
        jobs,
        problems,
        references,
        ...indexes,
      ]),
    },
  ],
});
