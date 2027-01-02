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
| `PartyImporter.parties`, in `./party/PartyImporter` | Organisations and people: their names, roles, tags and identifier, how to reach them, and an address |
| `PartyAddressImporter.addresses`, in `./party/PartyAddressImporter` | More addresses of theirs |
| `ContactImporter.contacts`, in `./party/ContactImporter` | The people to ask for at organisations, with their roles and titles |
| `ProfileImporter.customerProfiles`, `ProfileImporter.supplierProfiles`, in `./party/ProfileImporter` | The terms that a company sells to its customers on, and buys from its suppliers on |
| `ProfileImporter.creditHolds`, in `./party/ProfileImporter` | Which customers it refuses credit |
| `UnitImporter.units`, `CategoryImporter.categories`, `AttributeImporter.attributes`, each in `./catalogue/` | A tenant's own units, the categories of its products, and what their variants differ in |
| `ProductImporter.products`, `ProductImporter.variants`, in `./catalogue/ProductImporter` | Products with their SKUs, barcodes and packs, and each way that they come |
| `SupplierProductImporter.supplierProducts`, in `./catalogue/SupplierProductImporter` | What each supplier sells, and for how much |
| `PriceListImporter.priceLists`, `PriceListImporter.prices`, in `./catalogue/PriceListImporter` | A company's price lists, whom each is for, and the prices on them |
| `WarehouseImporter.warehouses`, `WarehouseImporter.locations`, in `./inventory/WarehouseImporter` | A company's warehouses, and the locations in them |
| `OpeningStockImporter.openingStock`, in `./inventory/OpeningStockImporter` | What it has in stock, by location and lot, and what that is worth |
| `SalesOrderImporter.orders`, in `./sales/SalesOrderImporter` | Its open sales orders, with what was shipped and invoiced of them |
| `PurchaseOrderImporter.orders`, in `./purchasing/PurchaseOrderImporter` | Its open purchase orders, with what was received and billed of them |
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
- **`match`** finds the records that a new row may be already: see [below](#likely-duplicates).
- **`secrets`** names the fields that are secret: see [below](#secrets).
- **`unique`** is the fields that no two rows may have alike. A dry run can't find these by itself, as it never saves the first of the two.

`Importer.optionalReference` names a record of a module that the host may not have, as an order does a warehouse. Where its importer is not listed, only a row that names one fails.

`Importer.makeDocument` makes one of records that take several rows, as an order has one for each line. The rows with the same key are one record. What they say of the record itself is the same in each, or is in one of them and empty in the others; two that differ fail with `imports.header-differs`. It is saved whole or not at all, and a later file never changes it. Its `line` and `lineReferences` are the columns of each line.

`Importer.YesOrNo` reads a cell that says yes or no, and `Importer.several` one that holds a list with semicolons in it.

Call a service, never a repository, so that the module's own rules and permissions hold. What they store must be in the unit of work that the import runs in, as it is for every service of effect-biz-orm. If yours is not, give a `check` too: a dry run calls that instead.

### Customers and suppliers

Run the files in this order, with the same `source`:

1. `party.parties`: who they are, each under an `id`, with `customer` or `supplier` among its `roles`.
2. `party.addresses` and `party.contacts`, if there are more than that file has. Each row has an `id` of its own, and names its `party` or `organisation` by the `id` of the first file.
3. `party.customer-profiles` and `party.supplier-profiles`, for each company: the terms, by `party`.
4. `party.credit-holds`, if any customer is refused credit.

One file often does for several of them. Where each customer has a contact in its own row, map the contact's `id` and `organisation` both to the customer's number.

**No consent to marketing is brought in with a party**, as the file is no evidence of one. What a customer owes is not either.

### The catalogue

Run the files in this order, with the same `source` as the suppliers and customers, which come first:

1. `catalogue.units`, for those that are not among [the standard ones](../catalogue/units.md), `catalogue.categories` and `catalogue.attributes`, if there are any.
2. `catalogue.products`, each under an `id`, which may be its SKU.
3. `catalogue.variants`, whose `product` is that `id`. **Prices, suppliers' terms, stock and orders name what this file brings in.** For products that come one way, run the file of products again here, with its one column for both `id` and `product`. For those that come several ways, each row gives the codes of its `options`.
4. `catalogue.supplier-products`: a row for each `supplier`, `variant` and `unit`.
5. `catalogue.price-lists`, then `catalogue.prices`, for each company. A list names one `customer`, or the `groups` that their profiles are in. **A list with neither is for everybody**, so give one of them on each list that isn't.

A price file that names a customer or a product that no earlier file had fails those rows in the dry run, with the line and the field.

Kits are not brought in.

### Stock and open orders

Run these last, on the day that you move, with the same `source`:

1. `inventory.warehouses`, then `inventory.locations` if stock is kept apart within them.
2. `inventory.opening-stock`, for each company: how much there is of each variant, in each location and lot, and what it is worth.
3. `sales.orders` and `purchasing.orders`, a row for each line, for each company. Leave out those that are finished. Each keeps its old number as its `formerNumber`, which `find` takes, and gets a new one of the company's own.

Let no stock move here before its opening stock is in: a variant that has moved is refused.

- **Nothing happens again for what had happened.** What an order says was shipped, received, invoiced or billed raises no message, invoice or stock movement. Only the rest is reserved, expected, shipped and invoiced. Opening stock is what is left after all of it.
- **What was shipped and not invoiced** is asked for with the order's next shipment, or at once by [`Invoicing.request`](../sales/invoicing.md#when).
- **Approvals and credit checks don't look at these orders**, as they were agreed on before. Give `sales-order:carry-over`, `purchase-order:carry-over` and `stock:open` to whoever does the move, and take them away after it.
- **An order in another currency** needs the exchange rate of the day that it was ordered on.
- **Products must be sold or bought still**: an order of one that was retired is refused.
- **What is owed from before is not brought in**: invoices, bills and prepayments are the finance migration's. A return of goods that the old system invoiced finds no invoice here to credit, so credit it by hand.
- **The ledger** has the stock's value against one account, [`inventory.opening`](../inventory/ledger.md#opening-stock), for the opening balances to clear.

### A company's people

Run the files in this order, with the same `source`, as each names records of those before it:

1. `party.parties`: who the people are, each under an `id`.
2. `hr.departments` and `hr.positions`, if there are any.
3. `hr.employees`, whose `person` is the `id` of the first file, and whose `manager` is another employee's `number`.
4. `hr.employment-contracts` and `hr.personal-records`, whose `employee` is that `number`.
5. `hr.tax-numbers`, if you keep them, by the same `employee`.

One file may do for several of them: map both `person` and `number` to its one column of staff numbers, for example. People who report to each other in a circle are refused in the dry run, with the lines they are on.

Leave balances and people who have left are not brought in.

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

## Likely duplicates

A new row may be a record that is here already, entered by hand or brought in from somewhere else. Nothing is joined to a record, or added beside one that it looks like, until somebody says so. The row fails with `imports.likely-match`, and the problem's `matches` are our ids of the records, the likeliest first. Choose for each such line, then check again:

```ts
import { Effect } from "effect";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";

// Joins the row on a line to the likeliest of what it was found to be like.
export const join = (id: ImportJob.ImportJobId, { line, matches }: ImportJob.Problem) =>
  Effect.gen(function* () {
    const jobs = yield* ImportJobs.ImportJobs;
    const [entityId] = yield* Effect.fromOption(matches);
    yield* jobs.choose(id, { choices: [{ line, choice: { _tag: "Join", entityId } }] });
    return yield* jobs.check(id);
  });

console.log(typeof join); // "function"
```

- **`Join`** makes the row that record. It is changed to what the row says, unless the import's `onChange` is `skip`, and later files find it under the source's key. Only one of the row's matches can be named: another fails with `imports.not-a-match`.
- **`Add`** saves the row as a new record.
- **`Skip`** leaves the row out. A later import of it asks again.

Rows that the same source tells apart are never asked about, however alike they are. One that comes to look like a record after the dry run fails when it is saved, rather than being added, so import the file again and choose. `commit` with `skipFailed` leaves every row out that is not chosen for.

The importers of parties and of contacts look for matches, by `Parties.findDuplicates`, and that of products by SKU and barcode. Others don't, and refuse a choice with `imports.no-matches`.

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
