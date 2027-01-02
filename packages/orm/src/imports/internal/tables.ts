/** The tables of imports, declared once. */

import * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportMapping from "@thomasfosterau/effect-biz/imports/ImportMapping";
import * as ImportReference from "@thomasfosterau/effect-biz/imports/ImportReference";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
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

/** The id of a choice. */
export const ChoiceId = Id.make("ImportChoiceId");

/** What was chosen for a row that may be a record which is here already. */
export class ChoiceRow extends Schema.Class<ChoiceRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/imports/internal/tables/ChoiceRow",
)({
  id: ChoiceId,
  /** The import. */
  importJobId: ImportJob.ImportJobId,
  /** The line of the file that the row starts on. */
  line: Schema.Int,
  /** What to do with it. */
  choice: ImportJob.Choice,
  audit: Audit.AuditFields,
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

const problemColumns = (declare: Tables.Declare) => {
  const { fields } = ImportJob.Problem;
  return {
    importJobId: declare.id(ImportJob.ImportJobId),
    pass: declare.integer(fields.pass),
    line: declare.integer(fields.line),
    column: declare.text(Schema.String).nullable().named("column_name"),
    field: declare.text(Schema.String).nullable(),
    code: declare.text(fields.code),
    message: declare.text(fields.message),
  };
};

const declareProblems = (declare: Tables.Declare) => {
  const problems = declare.entity("imports_problems", ImportJob.ProblemId, {
    ...problemColumns(declare),
    matches: declare.json(Schema.NonEmptyArray(Schema.String)).nullable(),
  });
  const { tenantId, importJobId, pass, line, id } = problems;
  return {
    problems,
    indexes: [declare.index(problems, "job_idx", [tenantId, importJobId, pass, line, id])],
  };
};

const declareChoices = (declare: Tables.Declare) => {
  const choices = declare.entity("imports_choices", ChoiceId, {
    importJobId: declare.id(ImportJob.ImportJobId),
    line: declare.integer(Schema.Int),
    choice: declare.json(ImportJob.Choice),
  });
  return {
    choices,
    indexes: [
      declare.index(choices, "line_key", [choices.tenantId, choices.importJobId, choices.line], {
        unique: true,
      }),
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
  const { choices, indexes: ofChoices } = declareChoices(declare);
  return {
    mappings,
    jobs,
    problems,
    references,
    choices,
    indexes: [...ofMappings, ...ofJobs, ...ofProblems, ...ofReferences],
    choiceIndexes: ofChoices,
  };
});

/** The problems as the first version has them, which never changes. */
const firstProblems = Tables.make((declare) =>
  declare.entity("imports_problems", ImportJob.ProblemId, problemColumns(declare)),
);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "imports",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_imports",
      declared: Effect.zipWith(
        tables,
        firstProblems,
        ({ mappings, jobs, references, indexes }, problems) => [
          mappings,
          jobs,
          problems,
          references,
          ...indexes,
        ],
      ),
    },
    {
      id: "0002_create_import_choices",
      declared: Effect.map(
        tables,
        ({ mappings, jobs, problems, references, choices, indexes, choiceIndexes }) => [
          mappings,
          jobs,
          problems,
          references,
          ...indexes,
          choices,
          ...choiceIndexes,
        ],
      ),
    },
  ],
});
