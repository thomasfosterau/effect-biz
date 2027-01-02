# Imports

Brings records in from a file: it shows everything that is wrong before anything is saved, and the same file can be run again safely.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";

const file = `code,name,parent
field,Field sales,sales
sales,Sales,
`;

export const bringIn = Effect.gen(function* () {
  const jobs = yield* ImportJobs.ImportJobs;
  const { id } = yield* jobs.start({
    importer: "hr.departments",
    source: "old-payroll",
    fileName: "departments.csv",
    content: file,
  });

  const checked = yield* jobs.check(id); // the dry run
  if (checked.counts.failed > 0) return (yield* jobs.problems(id)).items;

  const { counts } = yield* jobs.commit(id);
  return counts;
});

console.log(Effect.isEffect(bringIn)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/imports.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## What can be brought in

The host lists its importers with `Importer.layer`. These come with the modules:

| Importer | Brings in |
| --- | --- |
| `PartyImporter.parties`, in `./party/PartyImporter` | Organisations and people: their names, and an email address and a phone number |
| `DepartmentImporter.departments`, in `./hr/DepartmentImporter` | A company's departments, under their codes, and what each is part of |
| `PositionImporter.positions`, in `./hr/PositionImporter` | Its positions, the department of each, and what it reports to |
| `EmployeeImporter.employees`, in `./hr/EmployeeImporter` | Its employees, under their numbers: who each is, their first day, where they are, and whom they report to |
| `EmploymentContractImporter.contracts`, in `./hr/EmploymentContractImporter` | The contracts that they are on, from the day each took effect |
| `PersonalRecordImporter.personalRecords`, in `./hr/PersonalRecordImporter` | Their dates of birth, and somebody to call in an emergency |
| `TaxNumberImporter.taxNumbers`, in `./hr/TaxNumberImporter` | Their tax numbers, for a host that keeps them |

Each says in its doc comment which columns it reads. An importer that names another's records needs that one in the list too.

Make one of your own with `Importer.make`:

- **`row`** is the schema of a row. Each field is read from text, and an empty cell is an absent field.
- **`key`** is the fields that the source tells one record from another by.
- **`references`** are the fields that name another record by its key, each an `Importer.reference`. Your calls are given our id of it.
- **`create` and `update`** call the service that saves the record. Without `update`, a record that was brought in before is left alone. `update` is told which fields the file has a column for: leave the others as they are.
- **`ownCommits`** says which calls commit by themselves, before the import does: `"updates"` where `update` calls several commands that change one record, or `"all"` where `create` also keeps something that no unit of work holds. They are run again if the import is stopped there, so they must then come to the same. `"all"` needs a `check` too.
- **`secrets`** names the fields that are secret: see [below](#secrets).
- **`unique`** is the fields that no two rows may have alike. A dry run can't find these by itself, as it never saves the first of the two.

Call a service, never a repository, so that the module's own rules and permissions hold. What they store must be in the unit of work that the import runs in, as it is for every service of effect-biz-orm. If yours is not, give a `check` too: a dry run calls that instead.

### A company's people

Run the files in this order, with the same `source`, as each names records of those before it:

1. `party.parties`: who the people are, each under an `id`.
2. `hr.departments` and `hr.positions`, if there are any.
3. `hr.employees`, whose `person` is the `id` of the first file, and whose `manager` is another employee's `number`.
4. `hr.employment-contracts` and `hr.personal-records`, whose `employee` is that `number`.
5. `hr.tax-numbers`, if you keep them, by the same `employee`.

One file may do for several of them: map both `person` and `number` to its one column of staff numbers, for example. People who report to each other in a circle are refused in the dry run, with the lines they are on.

**A person who is in the system already is brought in a second time**: nothing looks for likely duplicates yet. Merge the two with `Parties.merge`. Leave balances and people who have left are not brought in.

### Secrets

An importer that reads secrets says which fields they are in, and with which [`Encryption`](../core/secrets.md) their files are to be kept. `TaxNumberImporter.taxNumbers` needs that service, and [`TaxNumbers`](../hr/README.md#tax-numbers). You give it the scheme of a number whose row has none:

```ts
import { Effect } from "effect";
import * as EmployeeImporter from "@thomasfosterau/effect-biz/hr/EmployeeImporter";
import * as TaxNumberImporter from "@thomasfosterau/effect-biz/hr/TaxNumberImporter";

// For `Importer.layer`, beside the importers of departments, positions and parties.
const importers = Effect.all(
  [EmployeeImporter.employees, TaxNumberImporter.taxNumbers({ scheme: "AU.TFN" })],
  { concurrency: 1 },
);

console.log(Effect.isEffect(importers)); // true
```

- The file is encrypted in the `BlobStore` until the import is over. Complete it or cancel it: one that is left keeps its file.
- The secret goes to the service that keeps it, and is in no job, problem, event or cross-reference.
- Nothing tells whether a secret changed, so a row that has one is saved again each time, and counted as updated. `onChange: "skip"` leaves it.

Only the fields that the importer names are protected. Leave a column of tax numbers out of any other file, even where no field is read from it: the whole file is kept as it is while that import waits.

## The file

It is CSV in UTF-8, whose first line names its columns. Quoted line breaks, a byte order mark and blank lines are read as spreadsheets write them. Give `delimiter` for one with semicolons or tabs. It has 10 MiB of characters at most.

A field is read from the column of its own name, whatever the case. Otherwise give `columns`, the header for each field, or keep them with `ImportMappings` and give the `mappingId`. Other columns are ignored.

The rows may be in any order. Each is saved after those it names, and rows that name each other in a circle are refused, with their lines.

## The dry run

`check` goes through the rows, each as if it were saved, and saves nothing. It does up to `rows` of them in a call, 200 unless you say: call it until the import is `checked`. `problems` then has what is wrong, with the line, the column, a `code` and a message. **None of it says what the file says**, so it can be shown and logged.

Two things are found only when rows are saved:

- A row that names another row of the file is not put to the module's own rules in the dry run, as the other is not saved yet.
- Neither is one against the rest of the file, but for its key, its `unique` fields and circles.

To check again after putting right what was not in the file, call `check` again. If the file was wrong, start another import.

## Saving

`commit` needs an import that is `checked`. If rows failed, say `skipFailed` to save the others. Like `check`, it does some rows in a call, so call it until the import is `completed`. Each call records an event, `imports.job.progressed`, to show how far it is.

- **It can stop anywhere.** Each row is saved in one commit with the import's own place in the file. Whatever stopped it, the next call goes on from there, and no row is saved twice.
- **It saves as whoever calls it.** A row that they may not save stops it with `Forbidden`, and somebody who may can go on. With `skipFailed`, that row fails instead.
- **`cancel`** gives it up. What was saved is kept.

## Running it again

Each record leaves a cross-reference: what the source knew it by, beside our id. The next file from the same `source` finds it:

- A row that says what it said before is skipped.
- A row that changed updates the record, or is skipped with `onChange: "skip"`. It overwrites changes made here since, but for fields that the file has no column for.
- A row that names a record of an earlier file by its old id finds it.

Name the source the same way each time, and two accounts of one system differently. `ImportReferences` reads the cross-references, for links of your own.

## Personal data

The file is in the host's `BlobStore` from the start until the import is completed or cancelled, and is then deleted. Cancel an import that you won't finish. If the store is down at the end, the call fails with `Unavailable`, and calling it again deletes the file. Cross-references keep each record's key for good.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./imports/Importer` | `make` and `reference`, and the `Importers` that a host has, from `layer`. |
| `./imports/ImportJob`, `./imports/ImportMapping`, `./imports/ImportReference` | The entities and the commands' inputs. |
| `./imports/ImportJobs`, `./imports/ImportMappings`, `./imports/ImportReferences` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./imports/ImportJobEvent`, `./imports/ImportMappingEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./imports/ImportPlan`, `./imports/Csv` | What a file comes to before any service is asked, for providers. |
| `./imports/HttpApi` | The same over JSON:API. It needs `@thomasfosterau/effect-jsonapi`. |
| `./imports/Rpc` | The same over `effect/rpc`. |
