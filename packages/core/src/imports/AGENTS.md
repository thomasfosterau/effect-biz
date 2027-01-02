# `@thomasfosterau/effect-biz/imports`

Data imports: files of records read, checked in a dry run, and saved through each module's own service, once however often they are run. Guide: [`docs/imports/`](../../../../docs/imports/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/imports/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs. An importer lives in the module whose records it saves (`hr/DepartmentImporter.ts`), which imports `./Importer`: never the other way.

## Invariants

- **`make` validates and authorises**, and a provider does neither. `check` and `commit` alone run as the caller, as they call other modules' services.
- **An importer saves through its module's service**, never a repository, so that the module's rules and permissions hold.
- **No fault, problem, error or event holds what the file says**: a fault names a field and a line. `Importer.faultsOf` drops an error's key and ids, which may be the file's own words. A business rule's `reason` is shown, so a reason must not quote its input.
- **A plan is pure and repeatable** (`ImportPlan.make`): a job keeps only how many of its rows are done, and finds its place again from the file.
- **A row commits with its cross-reference and with the job that counts it**, in one unit of work. That is what makes a row saved exactly once. The exception is an importer's `ownCommits`, which come before the import's: for changes that are several commands on one record, which one commit can't hold, and for what no unit of work holds, such as a secret. An import stopped between the two runs them again, so they must then come to the same.
- **Nothing is joined to a record, or added beside one it looks like, until a person chooses.** An importer with a `match` has such a row fail, in the dry run and at the commit alike, and a `Join` names only what `match` finds then. What one source knows by two keys is two records.
- **What a file has no column for stays as it is**; an empty cell of a column that it has says that there is nothing. `update` asks `columns.has`.
- **What was done before is not done again.** An importer of documents calls a command that records what had happened, without the events that others act on, and a document of several rows is one record: whole or not at all, never changed by a later file.
- **A dry run stores nothing but the job and its problems.** A row that names another row of the file which is yet to be saved is not put to the module's service.
- **A secret is in a field that `secrets` names**, never in the key. Its file is encrypted while it is kept, and a cross-reference's digest leaves it out, so a row that has one is saved again each time.
- **Only what is no fault of the row stops a commit**: an unavailable store, and a caller who may not save it. The job stays at that row.
- **A file is kept in the host's `BlobStore` only until the import is over.**
- **Only CSV is read.** Another format is another reader of `Csv.Line`s.

## Terms

- **Importer** — what brings in one kind of record: a row's schema, its key, and the service calls that save it.
- **Source** — the system that a file came from, whose ids are told apart from any other's.
- **Document** — a record that takes a row for each of its lines.
- **Key** — what the source knows a record by.
- **Cross-reference** — a source's key beside our id of the record.
- **Import job** — one file, and how far it has come. A **pass** goes through its rows once, to check them or to save them.
- **Mapping** — which column each field of an importer is read from, kept to be used again.
- **Problem** — a fault as a job keeps it.
- **Match** — a record that is here already and may be what a new row says. A **choice** is what a person says to do with the row: join it, add it or skip it.
