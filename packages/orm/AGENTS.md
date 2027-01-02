# @thomasfosterau/effect-biz-orm

Stores effect-biz's records in the host's database, on [effect-orm](https://github.com/thomasfosterau/effect-orm). Core defines the services; this package is one provider of them. It holds the base each module's storage is built on, its SQL foundation ([`src/sql/`](src/sql/AGENTS.md)) with the tables of core's own records, and the storage of the ledger, inventory, purchasing, support tickets, the CRM, HR, payroll, sales, payables, receivables, the catalogue, parties, imports, approvals and processes, with the durable workflow engine. Guide: [`docs/orm/`](../../docs/orm/README.md).

## Boundary

Imports core's foundation, `./ProviderInternal` included, the module a directory stores, and those whose services it asks; core never imports this package. A module's storage is a directory, `src/<module>/`, with its tables, migrations and service layers. A rule that is true whatever keeps the records stays in core; a decision made on what is stored is made here. effect-orm's types may appear in this package's declarations, never in core's.

## Invariants

- **One declaration.** A table is declared once, with `Tables.make`; its migrations, repository and queries all come from it. No hand-written `CREATE TABLE`.
- **A shipped version never changes.** `Migrator` checks a checksum of the SQL, which effect-orm renders, so effect-orm is pinned exactly, and `tests/Migrations.test.ts` holds what it renders. Never update those snapshots to make an upgrade pass. A new version declares the whole schema again and is a diff from the one before.
- **Writes go through the unit of work only**: `Repository`, its `alongside`, or `Statements.statement` staged as a guarded write. effect-orm's `db.batch`, `db.transaction` and live migrator are not used: on D1 a stale update in `db.batch` commits the rest of the batch, and the other two need an interactive transaction.
- **A module reads another through its services, never its stores** or tables, as the system principal of its `lookUp` (`internal/lookUp.ts`, or a link's own), with `asSystem` or the readers in `party/internal/reading.ts` and `catalogue/internal/reading.ts`. An action that it starts to use joins its `lookUp`, or hosts answer `Unavailable`. What it changes for the caller it changes as the caller.
- **Reads go through `Statements.read`**, so an outage is `Unavailable` and anything else a defect. Every query of a tenant's rows filters by `tenantId`: effect-orm does not add it, and the suites fail one that does not (see [Tests](#tests)).
- **At most 100 parameters a statement** (D1): insert many rows with `Statements.insertAll`.
- **Exact numbers.** A decimal is `declare.decimal`, a whole number that may pass 2^53 `declare.wholeNumber`, and a sum `Statements.sum`: each travels as text.
- **A report's facts are one table, declared and written by `Reports` alone.** A record's facts are replaced as a whole. SQLite adds up no decimal exactly, so a sum is two whole numbers, before and after the point.
- **`WebhookInbox` is a migrations module of its own**, which depends on no other: only a host that is sent webhooks needs its table.
- **`SecretStore` is a migrations module of its own** too, and its table holds no secret that is not encrypted. `put` and `delete` commit at once, never with an open unit of work, and each statement runs as the tenant that the reference names.
- **`findIndexes`, and `optionalKey` for a field that a row may lack, must match what core's `find` orders by**; the suite checks the query plan.

### Bills (`src/bills/`)

- **What is kept of an order** (`billed_orders`, `order_clearings`) **is read with `of` before it is first inserted**, so that whoever is overtaken starts again.
- **`InventoryLink` adds up what came from the events alone**, and what was billed from the bills as they are now. It reads its own row first, then the bills: the other way around could miss a bill that was approved meanwhile.
- **`internal/stores.ts` is not provided to the host**: `Bills.layer` and the subscribers build it for themselves, over the same database.
- **`InventoryLink` loads the inventory module**, so it is a subpath of its own.

### The ledger (`src/ledger/`)

- **`checkEntry` in `internal/journals.ts` is the only way in** for a posted journal.
- **A journal is stored with the books held** (`books.hold`), so that a period closed meanwhile is a conflict, and a year closes with `books.settle`, so that a posting made meanwhile is one. The books are held before a number is taken, for one order of locks.
- **No balance is stored.** Each is added up from the postings, in integer minor units, and the unit of work writes a journal's postings with it.
- **What has dimensions is in `ledger_dimension_postings` as well**, a row for each dimension of each `part` of a journal, which is the lines of one account with the same ones. What has none is not stored: it is what is left of the account.
- **The journals that close a year are known by their keys** (`closingKeys` in `internal/rows.ts`), and nothing else's key begins as theirs do.
- **No account that was posted to is deleted.**
- **One journal is numbered in a unit of work.**
- **A row's id is a UUIDv7**, and any other id is not looked up: Postgres would refuse it.
- **The account mapping is a migrations module of its own**, so that a company can have it without the ledger's tables. An account's id in it is in JSON, never a `uuid` column: another provider's is no UUID.
- **`./ledger/Ledger` and `./ledger/AccountMappings` are all that is public.** The repositories are internal, and the tests run on SQLite rather than in memory.

### Inventory (`src/inventory/`)

- **Whatever changes stock goes through `internal/books.ts`** (`open`, then `post`, `reserve` and the rest), which writes the moves, the levels, the lots, the reservations, the costs and the entries in one batch. Never write one of those tables elsewhere.
- **The levels are what the moves come to, the costs what the entries do, and each level's `reserved` what the reservations' `allocations` do.** `ledgerSuite` checks it with whatever is done, in any order.
- **At most one document is numbered in a unit of work.**
- **`internal/stores.ts` is not provided to the host**: `Inventory.layer` and each subscriber build it for themselves, over the same database.
- **`SalesLink` and `PurchasingLink` load those modules**, so each is a subpath of its own.
- **`DailyJournals` is a migrations module and a layer of its own**, for a host that lets its companies choose one journal a day. A day is one row, whatever was posted in it. So is `StockReports`, whose rows can all be written again.

### Purchasing (`src/purchasing/`)

- **At most one document is numbered in a unit of work.** `createFromRequisition`, `award` and `accept` commit one order at a time, and go on with the rest when they are called again.
- **The unit of work that puts a requisition's line on an order or in a request marks it**, and the one that takes it off frees it.
- **A suggestion is one per run, variant and warehouse**, and at most one of them is open for a variant and warehouse.
- **A document names no merged party** once `PurchasingSubscriber.repointMerged` has run, unless it is archived. A new party field joins it.
- **`internal/stores.ts` is not provided to the host**: `Purchasing.layer` and the subscribers build it for themselves, over the same database.
- **`PurchaseReturns` is in `Purchasing.layerReturns`, apart from `Purchasing.layer`**: it asks for the `ReturnedGoods` port, whose stock moves join the unit of work that sends the return.
- **`DropshipSubscriber` loads the sales module**, so it is a subpath of its own.

### Imports (`src/imports/`)

- **A row is saved in one unit of work** (`commitNext` in `internal/jobs.ts`): the record, its cross-reference, its problems and the job's place in the file. The job is read again in it, so whoever is overtaken goes on with the next row.
- **A choice is kept by the line of its row** (`imports_choices`), one for each, and starts the check again, so that no commit goes by a dry run that did not know of it.
- **A dry run ends each save with a failure** (`Undone`), which makes the unit of work drop what was staged.
- **The digest of a row leaves this package nowhere.** Nothing secret goes in it: a SHA-256 of a short number is soon guessed. `internal/files.ts` alone reads and writes a job's file, encrypted where its importer has `secrets`, under the kind `ImportFile`, which never changes.
- **`internal/stores.ts` is not provided to the host.**

### Support tickets (`src/service/`)

- **What both services do to a ticket is in `internal/desk.ts`.** Only its `download` returns a file's bytes, once the file is found on a message the caller may see.
- **`internal/customerTickets.ts` reads no internal note**: its queries of messages name the visibility. A list applies `visibleTo` inside the query, never to a page already read.
- **`openAsGuest` never looks at the parties**, so its work is the same for any address.
- **A ticket names no merged party** once `TicketSubscriber.repointMerged` has run: a command that stores a party's id stores its survivor's.
- **Every queue that gives a ticket out writes its `ticket_queue_turns` row**, whichever way it chooses, in the transaction that gives the ticket: the row's version is what sends two at once to two people. What takes no turn (a ticket already in the queue, or finished) writes none.
- **Routing runs from `service.ticket.opened`, never while a ticket is opened**, so opening one is the same work for a guest whoever they are, and only for a ticket in no queue.
- **`announceDue` asks for the tickets whose `alert_at` has passed**, one unit of work each, so that running twice or late records each once. A queue that a target escalates to cannot be archived.
- **A list ordered by `dueAt` leaves out the tickets that have none.**
- **`TicketReports` is a migrations module and a layer of its own**, whose rows can all be written again.
- **A ticket's records are written to `ticket_records` with its row**, in one transaction, for `find({ record })`.
- **`SalesLink` loads the sales module**, so it is a subpath of its own. It starts a record and links it in one unit of work, as the caller: the ticket's version is what makes one of two starts. Its `customerRecords` shows no order or return but the caller's own and those of an organisation they manage.
- **A condition of `TicketQuery` is a case of `tests/service/repositorySuite.ts`**, and a list that a screen shows has an index.
- **`internal/stores.ts` is not provided to the host**: `Service.layer`, `Service.resolver`, the subscribers and the timeline build it for themselves, over the same database.
- **`TicketTimeline` loads the CRM module's port**, so it is a subpath of its own.

### Timelines

- **`internal/timelines.ts` reads a party's documents by when they last changed**, as nothing on one is later than its `updated_at` or earlier than its `created_at`. An entry says when from the document's own dates: a step that has no date gets one, rather than a table of entries.
- **An entry has a number, what happened and a link.** Whoever reads the timeline sees it, whatever the policies on the document say.

### The CRM (`src/crm/`)

- **A conversion commits as one**: the parties and the lead's change are in one unit of work, at the version the parties were chosen from. `Opportunities.convertLead` is one with it, and uses the ids `Leads.convert` returns: a read inside a unit of work does not see its writes.
- **Every write of a consent goes through `internal/consentWrites.ts`**, which keeps its changes in the order they were made.
- **A record names no merged party** once the subscribers' `repointMerged` have run, but for an archived static segment.
- **A lead's and an activity's lookups are written with the row**, in one transaction (`crm_lookups`). A field they are found by that no column holds joins `lookupsOfLead` or `lookupsOfActivity` in `internal/stores.ts`.
- **A condition of `LeadQuery`, `ActivityQuery` or `OpportunityQuery` is a case of its suite in `tests/crm/`**, and a list that a screen shows has an index.
- **`OpportunitySubscriber.winAccepted` changes no opportunity that is closed.** It loads sales' events, which nothing else here does.
- **`internal/stores.ts` is not provided to the host**: `Crm.layer`, `Crm.layerTimeline` and the subscribers build it for themselves, over the same database.

### Sales (`src/sales/`)

- **The `ApprovalGate` is asked outside the unit of work**, and the command goes on at the version that was asked about.
- **A document names no merged party** once `SalesSubscriber.repointMerged` has run, unless it is archived. A new party field joins it. An order that is moved records `sales.order.repointed`, which the report of what was ordered needs.
- **`SalesReports` is a migrations module and a layer of its own**, whose rows can all be written again.
- **A return and its order commit as one** (`internal/returnWriting.ts`).
- **An order is stored by `store` of `internal/orderWriting.ts`**, which says when the last of it was fulfilled.
- **A condition of `QuotationQuery` or `SalesOrderQuery` is a case of its suite in `tests/sales/`**, and a list that a screen shows has an index.
- **`internal/stores.ts` is not provided to the host**: `Sales.layer` and the subscribers build it for themselves, over the same database.

### The catalogue (`src/catalogue/`)

- **`conditionsOf` and `lookupsOf` in `internal/lookups.ts` define `Products.find`.** A condition added to `Product.ProductQuery` joins them, and the cases of `tests/catalogue/productsSuite.ts`.
- **A product's lookups are written with its row**, in one transaction (`product_lookups`).
- **A SKU and a barcode are one product's alone.** The service checks for a precise error; the unique index holds it for commands that run at once. A field that is to be unique joins `lookupsOf` and that index.
- **`Pricing.quote` reads everything first**, in a number of statements that does not grow with the lines (`tests/catalogue/Catalogue.test.ts` counts them), and core's engine decides.
- **A price list, a rule and a supplier's terms name no merged party** once the subscribers have run. A new party field joins them.
- **`internal/stores.ts` is not provided to the host**: `Catalogue.layer`, `SupplierCosts.layer` and the subscribers build it for themselves, over the same database.

### Parties (`src/party/`)

- **`internal/lookups.ts` defines `find`**: a party's lookups are stored in the batch that writes it, and a query's are looked up. A new condition goes there, with a case in `tests/party/repositorySuite.ts`. A lookup whose value changes for the same party needs a migration that rewrites the stored ones.
- **`party_lookups` is derived**, and never read back into a party.
- **One party holds an identifier, and one an account.** The service checks it, and a unique index holds it, since two concurrent commands can both pass the check.
- **A merge stages the tombstone's write first**, so that the unique index sees an identifier given up before it is taken. All of it commits as one.
- **An archived person's account resolves to nobody.**
- **`internal/stores.ts` is not provided to the host**: `PartyDirectory.layer` and `PartyDirectory.resolver` build it for themselves, over the same database.

### Approvals, processes and the workflow engine (`src/workflow/`)

- **Only `Engine` knows which engine it is.** Everything else needs the `WorkflowEngine` service, and core's `engineSuite.ts` runs on each engine.
- **The engine's tables are Effect's**, with Effect's migrations: don't copy their DDL into `Workflow.module`.
- **A request's `waitingOn` is written to `approval_waiting` with the request**, in one transaction.
- **A condition of `RequestQuery` or `DelegationQuery` is a case of `tests/workflow/approvalsSuite.ts`**, and a list that a screen shows has an index.
- **A process's id is its workflow's execution id**, which is text and has the tenant in it. What is written to `workflow_processes` is decided in core (`recording`).
- **`internal/stores.ts` is not provided to the host**: `Workflow.layer` builds it for itself.

### Manufacturing (`src/manufacturing/`)

- **What bills and routings do alike is in `internal/revisions.ts`**: drafting, revising, activating, retiring and archiving.
- **A bill's uses are written with its row** (`manufacturing_bom_uses`), and a routing's work centres with its own (`manufacturing_routing_centres`), in one transaction. The uses are every variant of its components and their alternates, and where-used and the check for cycles go by them.
- **A revision's number is the highest there is and one more**, archived bills included; the unique index refuses one that was taken meanwhile, and the unit of work tries again.
- **A work order is written in one unit of work with its reservations and what is expected of it**, and one is numbered in each. `WorkOrders` loads the inventory module, so it is a subpath of its own.
- **`Planning` is a migrations module and a layer of its own**, and loads the inventory module. It keeps forecasts and lot sizes too. It reads the snapshot (`internal/snapshot.ts`), core plans it, and a run is written once with its lines. It applies one through the `WorkOrders` service, each order in a unit of work of its own.
- **`PurchasingLink` loads the purchasing module**, so it is a subpath of its own.
- **`internal/stores.ts` is not provided to the host**.

### HR (`src/hr/`)

- **Every command, but those on templates and on the tasks of a checklist, runs in `command` of `internal/changing.ts`**, which holds the tenant's row in `hr_charts` before it reads: cycles, overlapping employments and contracts, and things in use are checked on what is still so at the commit.
- **`internal/reporting.ts` looks up, and core's `Reporting` decides.** Neither a status nor a manager is stored.
- **`OrgChart` names nobody where it is not clear who is meant**: the wrong approver is worse than none. It loads the workflow module's port, so it is a subpath of its own.
- **A tax number is put under a new reference before the commit** (`internal/taxNumbers.ts`), and the one it replaces deleted after it, so that no failure loses or swaps a number.
- **A change of leave is a whole number of millionths** (`LeaveAmount` in `internal/tables.ts`), so that a sum is exact on SQLite too.
- **`LeaveLedger` checks what there is inside `command`**, so that two takings at once can't both have the last of it. So does `submit` of `LeaveRequests`.
- **Only `internal/leavePosting.ts` writes entries**, for the ledger and for requests.
- **A decision counts only for the approval that the request still waits for** (`settling`), by its id.
- **An employee names no merged party** once `HrSubscriber.repointMerged` has run, unless they are archived.
- **`internal/stores.ts` is not provided to the host**: `Hr.layer`, `OrgChart.layer` and the subscriber build it for themselves, over the same database.

### Assets (`src/assets/`)

- **What changes what is part of what holds the company's row in `asset_registers` first** (`holding` in `internal/keeping.ts`), as a check for cycles, or for parts, must be so still at the commit. What changes one asset alone does not.
- **A placement is written with each version of an asset that is somewhere else**, in one unit of work, under that version, and no row of `asset_placements` is ever changed.
- **What is part of an asset moves and goes with it**, each part with a placement and an event of its own.
- **Employees, departments, warehouses and locations are read through their services** (`internal/placing.ts`), as `assets.look-up`.
- **`AssetFiles` has a layer of its own**, as it needs the host's `Attachments`, and so has `Acquisitions`, which needs inventory.
- **Goods become an asset in one unit of work** with the move that takes them out of stock, which asks inventory's `Withdrawals` as `assets.capitalise`. Two that want one receipt's line take turns by `asset_registers`, and a unique index holds them to one asset.
- **The first version of the table of assets is declared apart** from what the second adds: never change it.

### Payroll (`src/payroll/`)

- **A code is one calendar's, and one item's, in a company.** The service checks for a precise error; the unique index holds it for commands that run at once.
- **A pay setup's row is kept under the employee's id**, through `keptById`, so that two first saves at once don't fail.

### Payables (`src/payables/`)

- **`payable_entries` is written only alongside its payable**, from core's `Rules.entriesOf`, and no row of it is ever changed: an ageing of a day that has passed adds them up.
- **`BillsLink` loads the bills module**, so it is a subpath of its own. What makes payables of another module's documents is another.
- **`PurchasingLink` reads the payables after the order**, in the unit of work that writes it: the other way around could write what is no longer so over what is.
- **Payables are made from the document as it is now**, not from its event alone: one that was voided before its approval was heard of owes nothing.
- **What is decided of a payable goes through `move`** (`internal/payables.ts`), which also stores the payable that it makes, if any.
- **The first two versions of the tables are declared apart** from what later ones add: never change them.
- **`payee_account_details` is read only by `PayeeAccountStore.detailsOf`**, for `reveal` and for what pays. No list or read of an account joins it, and no index or unique constraint holds a number, as a database's error repeats the key.
- **`internal/stores.ts` is not provided to the host**: `Payables.layer` and each subscriber build it for themselves, over the same database.

### Receivables (`src/receivables/`)

- **Receivables and allocations are written together**, by `internal/writing.ts`, from the `Books` that core's rules change. A read inside a unit of work does not see its writes, so each receivable is taken into the books once, changed there, and written once.
- **The versions of both receivables are what keeps one from being settled twice**: an allocation always writes both, and the one that loses is worked out again on what the other left.
- **`receivable_entries` is written only alongside its receivable or allocation**, from core's `Rules`, and no row of it is ever changed. What a receivable's entries add up to is its `outstanding`.
- **Receivables are made from the document as it is now**, not from its event alone, and a credit note's event may come before its invoice's.
- **A payment is written with its receivable and allocations.** Its external key is looked up first, and the unique index turns two at once into a conflict, which looks again.
- **`InvoicingLink.tellInvoices` holds the receivables that it read** (`receivables.hold`), so that an invoice never says it is paid by an allocation that was undone meanwhile.
- **`InvoicingLink` loads the invoicing module, and `SalesLink` the sales module**, so each is a subpath of its own. A credit check reads for the company, not for whoever asked.
- **`internal/stores.ts` is not provided to the host**: `Receivables.layer` and each subscriber build it for themselves, over the same database.

### Webhooks (`src/webhooks/`)

- **`webhook_queue` is written only alongside its delivery**, and holds ids and times alone, as it is the one table that is read across tenants. A claim moves `due_at` to the end of its lease.
- **The version of a delivery decides who settles it**: of two senders with the same claim, the second is a conflict.
- **`delivered_at` stays when a delivery is replayed**: it says that the endpoint worked then.

## Tests

`tests/vouchers.ts` is a sample module with what a ledger asks of storage. `tests/suite.ts` runs it on SQLite, on D1's batch commit (simulated on SQLite) and, with `EFFECT_BIZ_PG_URL`, on Postgres. `tests/ledger/` does the same for the ledger, core's contract for it included, and `tests/inventory/`, `tests/purchasing/`, `tests/service/`, `tests/crm/`, `tests/hr/`, `tests/payroll/`, `tests/sales/`, `tests/catalogue/`, `tests/party/` and `tests/workflow/` for those modules, over the fixtures of core's tests for the modules beneath it.

Every suite takes its database from `tests/databases.ts`, whose guard (`tests/tenancy.ts`) reads each statement that runs, and fails the case unless:

- each table in it is held to the caller's tenant by a `tenant_id = <bound value>` of its own, ANDed in the `WHERE` or in its `ON`, in every subquery too;
- each row it inserts is the caller's tenant's;
- each table it creates has a `tenant_id`. Only the tables listed there, each with its reason, have none or are read across tenants.

With `EFFECT_BIZ_PG_ROW_SECURITY=true` the Postgres suites run with row-level security on, as a role that owns no table (`tests/rowSecurity.ts`), and CI runs them both ways. A case that fails only then runs a statement without its tenant in the context. If it is meant to reach every tenant, see `RowSecurity` in [`src/sql/AGENTS.md`](src/sql/AGENTS.md), and add the table to the list in `tests/rowSecurity.ts`.

The guard sees only what a suite runs, so cover every query of your own. Never build a suite on `Testing.layerSqlite` or `TestingPostgres.layerPostgres`, which have no guard. The exception is `tests/sql/`, whose suites of the foundation's own parts write their SQL by hand; those of core's own tables (`foundationSuite.ts`) have the guard.
