/**
 * The model of an import: one file, what is read from it, and how far it
 * has come. It is checked as a whole before anything is saved.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as PersonalData from "../PersonalData.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Csv from "./Csv.js";
import * as Importer from "./Importer.js";
import * as ImportMapping from "./ImportMapping.js";
import * as ImportReference from "./ImportReference.js";

/** The kind of entity an import is: what errors, events and policies name. */
export const ENTITY = "ImportJob";

/** The id of an import. */
export const ImportJobId = Id.make("ImportJobId");

/** The id of an import. */
export type ImportJobId = typeof ImportJobId.Type;

/**
 * Where an import stands: its rows are being checked, or are; they are being
 * saved, or are; or it was given up, with what was saved by then kept.
 */
export const Status = Schema.Literals([
  "checking",
  "checked",
  "committing",
  "completed",
  "cancelled",
]);

/** Where an import stands. */
export type Status = typeof Status.Type;

/**
 * What to do with a row whose record is here already, from an earlier import
 * or joined to it by a {@link Choice}, and says otherwise.
 */
export const OnChange = Schema.Literals(["update", "skip"]);

/** What to do with a row whose record is here already. */
export type OnChange = typeof OnChange.Type;

/** What can come of a row. */
export const Outcome = Schema.Literals(["created", "updated", "skipped", "failed"]);

/** What can come of a row. */
export type Outcome = typeof Outcome.Type;

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** How many rows came to each outcome. */
export const Counts = Schema.Struct({
  /** Saved as new records, or that would be. */
  created: Count,
  /** Saved over records imported before, or that would be. */
  updated: Count,
  /** Left alone, as they were imported before. */
  skipped: Count,
  /** Refused; each has a problem that says why. */
  failed: Count,
});

/** How many rows came to each outcome. */
export type Counts = typeof Counts.Type;

/** No rows. */
export const noCounts: Counts = { created: 0, updated: 0, skipped: 0, failed: 0 };

/** The name of a file, as its sender gave it. */
export const FileName = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255));

/** The name of a file, as its sender gave it. */
export type FileName = typeof FileName.Type;

/** An import of a company's. */
export class ImportJob extends Schema.Class<ImportJob, { readonly brand: unique symbol }>(
  "@effect-biz/imports/ImportJob/ImportJob",
)({
  /** Its id. */
  id: ImportJobId,
  /** The company it is for. */
  companyId: Tenancy.CompanyId,
  /** What reads and saves its rows. */
  importer: Importer.Name,
  /** The system that the file came from. */
  source: ImportReference.Source,
  /** What the file was called. */
  fileName: FileName.pipe(PersonalData.annotate("contact")),
  /** What is between the file's cells. */
  delimiter: Csv.Delimiter,
  /** The header of the column that each field is read from. */
  columns: ImportMapping.Columns,
  /** What to do with a row that was imported before and has changed since. */
  onChange: OnChange,
  /** Where it stands. */
  status: Status,
  /** How many times its rows were gone through: each check is one, and so is saving them. */
  pass: Count,
  /** How many rows the file has. */
  rows: Count,
  /** How many of them this pass has done. */
  done: Count,
  /** What came of those. */
  counts: Counts,
  /** Who started it and last went on with it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** The most characters that a file may have. */
export const maxContentLength = 10 * 1024 * 1024;

/** What an import takes. Give it a kept mapping, or the columns, or neither where each column is named as its field is. */
export const StartInput = Schema.Struct({
  /** What is to read and save the rows. */
  importer: Importer.Name,
  /** The system that the file came from: its ids are told apart from any other's. */
  source: ImportReference.Source,
  /** What the file is called. */
  fileName: ImportJob.fields.fileName,
  /** The file, whose first line names its columns. */
  content: Schema.String.check(Schema.isMaxLength(maxContentLength)),
  /** What is between its cells: a comma unless given. */
  delimiter: Schema.optionalKey(Csv.Delimiter),
  /** A kept mapping of the same importer. */
  mappingId: Schema.optionalKey(ImportMapping.ImportMappingId),
  /** The header of the column that each field is read from. */
  columns: Schema.optionalKey(ImportMapping.Columns),
  /** What to do with a row that was imported before and has changed since: `"update"` unless given. */
  onChange: Schema.optionalKey(OnChange),
});

/** What an import takes. */
export type StartInput = typeof StartInput.Type;

/** How many rows one call goes through, when it does not say. */
export const defaultRows = 200;

/** The most rows that one call goes through. */
export const maxRows = 1000;

/** How much one call does. */
export const BatchInput = Schema.Struct({
  /** How many rows to go through at most: {@link defaultRows} unless given. */
  rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxRows })).pipe(
    Schema.optionalKey,
  ),
});

/** How much one call does. */
export type BatchInput = typeof BatchInput.Type;

/** How to save the rows. */
export const CommitInput = Schema.Struct({
  ...BatchInput.fields,
  /** Whether to save the good rows of a file that has bad ones. It is asked for when saving begins. */
  skipFailed: Schema.optionalKey(Schema.Boolean),
});

/** How to save the rows. */
export type CommitInput = typeof CommitInput.Type;

/** What to do with a row that may be a record which is here already. */
export const Choice = Schema.Union([
  /** It is that record, which must be one of the row's matches. */
  Schema.TaggedStruct("Join", {
    /** Our id of the record. */
    entityId: Schema.NonEmptyString,
  }),
  /** It is another record: save it as a new one. */
  Schema.TaggedStruct("Add", {}),
  /** Leave it out. */
  Schema.TaggedStruct("Skip", {}),
]);

/** What to do with a row that may be a record which is here already. */
export type Choice = typeof Choice.Type;

/** The most rows that are chosen for at once. */
export const maxChoices = 100;

/** What to do with some rows, in place of what was chosen for them before. */
export const ChooseInput = Schema.Struct({
  /** A choice for each row. */
  choices: Schema.NonEmptyArray(
    Schema.Struct({
      /** The line of the file that the row starts on. */
      line: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      /** What to do with it. */
      choice: Choice,
    }),
  ).check(Schema.isMaxLength(maxChoices)),
});

/** What to do with some rows. */
export type ChooseInput = typeof ChooseInput.Type;

/** The id of a problem. */
export const ProblemId = Id.make("ImportProblemId");

/** Why a row was refused, in one of an import's passes. It never holds what the file says. */
export class Problem extends Schema.Class<Problem, { readonly brand: unique symbol }>(
  "@effect-biz/imports/ImportJob/Problem",
)({
  /** Its id. */
  id: ProblemId,
  /** The import. */
  importJobId: ImportJobId,
  /** The pass it was found in. */
  pass: Count,
  /** The line of the file that the row starts on. */
  line: Schema.Int,
  /** The header of the column it is about, if it is about one. */
  column: Schema.OptionFromNullOr(Schema.String),
  /** The importer's field it is about, if it is about one. */
  field: Schema.OptionFromNullOr(Schema.String),
  /** What kind of thing it is: `"imports.invalid-value"`, or the code of the rule that was broken. */
  code: Schema.String,
  /** What is wrong. */
  message: Schema.String,
  /** Our ids of the records that the row may be, the likeliest first: choose between them with `choose`. */
  matches: Schema.OptionFromNullOr(Schema.NonEmptyArray(Schema.String)),
  /** When it was found. */
  audit: Audit.AuditFields,
}) {}
