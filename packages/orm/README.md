# @thomasfosterau/effect-biz-orm

**Disclaimer:** This is an experiment. Don't use it in production.

Stores the records of [`@thomasfosterau/effect-biz`](https://www.npmjs.com/package/@thomasfosterau/effect-biz) in your own database, Postgres, SQLite or Cloudflare D1, on [effect-orm](https://www.npmjs.com/package/@thomasfosterau/effect-orm). effect-biz defines the services; this package is one provider of them.

It holds the ledger, inventory, purchasing, support tickets, the CRM, sales, the catalogue, parties, tax, invoices, bills and approvals, the durable workflow engine, core's own records (companies, number sequences, the outbox, notes, attachments and the audit trail), and the base that storage is built on: tables declared once, and the migrations, repositories and typed queries that come from them, over a unit of work that commits each command as one.

## Install

```bash
pnpm add @thomasfosterau/effect-biz @thomasfosterau/effect-biz-orm effect
```

`effect` is a peer (`^4.2.1`), and so is the client for your database (`@effect/sql-pg`, `@effect/sql-d1`, …). They also need `@thomasfosterau/effect-auth`, an optional peer. Two more are for the test databases: `@effect/sql-sqlite-node` (`./sql/Testing`) and `@effect/sql-pg` (`./sql/TestingPostgres`). Not on npm yet.

## Example

Declare a table, and get its name and columns as the host's database has them:

```typescript
import { Effect, Schema } from "effect";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
import * as Table from "@thomasfosterau/effect-orm/Table";

const tables = Tables.make((declare) =>
  declare.entity("notes", Id.make("NoteId"), { body: declare.text(Schema.String) }),
);

Effect.runPromise(tables.pipe(Effect.map(Table.getName), Effect.provide(Testing.layerSqlite))).then(
  console.log,
); // "effect_biz_notes"
```

## Modules

| Module | What it does |
| --- | --- |
| `./Tables` | Declares a module's tables and indexes, for the dialect and under the names the host chose |
| `./Columns` | The column types, each stored as effect-biz's SQL layers store it |
| `./Migrations` | The migrations between declared versions, for `./sql/Migrator` |
| `./Repository` | An entity's repository, from its table |
| `./Reports` | The table of a [report](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/reports.md)'s facts, and the store that adds them up |
| `./Statements` | effect-orm queries as statements to commit, inserts of many rows, reads and exact sums |
| `./sql/*` | [The SQL foundation](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/sql/README.md): the dialects, the migrator, the unit of work, and the tables of core's own records |
| `./ledger/Ledger` | The [ledger](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/ledger.md): its services, and the migrations of its tables |
| `./inventory/Inventory` | [Inventory](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/inventory.md): its services, and the migrations of its tables |
| `./inventory/InventorySubscriber`, `./inventory/SalesLink`, `./inventory/PurchasingLink`, `./inventory/CatalogueLink` | What joins inventory to approvals and to the other modules |
| `./inventory/StockReports` | [The report of what stock moved](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/inventory.md#the-reports): its store, and the migration of its table |
| `./ledger/AccountMappings` | [Which accounts modules post to](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/ledger.md#the-account-mapping): the service, and the migration of its table |
| `./purchasing/Purchasing` | [Purchasing](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/purchasing.md): its services, and the migrations of its tables |
| `./purchasing/PurchasingSubscriber`, `./purchasing/DropshipSubscriber`, `./purchasing/PurchasingTimeline`, `./purchasing/ReplenishmentRunner` | What joins purchasing to approvals, parties, sales and the CRM's timeline, and the workflow of a planning run |
| `./exchange-rates/ExchangeRates` | [Exchange rates](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/exchange-rates.md): its services, and the migrations of its tables |
| `./payment-terms/PaymentTerms` | [Payment terms](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/payment-terms.md): its services, and the migrations of its tables |
| `./tax/Tax` | [Tax](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/tax.md): its services, and the migrations of its tables |
| `./service/Service` | [Support tickets](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/service.md): their services, and the migrations of their tables |
| `./service/TicketSubscriber`, `./service/TicketTimeline` | What joins tickets to merged parties, to the audit trail and to the CRM's timeline |
| `./sales/Sales` | [Sales](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/sales.md): its services, and the migrations of its tables |
| `./sales/SalesReports` | [The report of what was ordered](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/sales.md#the-reports): its store, and the migration of its table |
| `./sales/SalesSubscriber`, `./sales/CustomerOrders`, `./sales/SalesTimeline` | What joins sales to finance, the warehouse, merged parties, products and the CRM's segments and timeline |
| `./catalogue/Catalogue` | [The catalogue](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/catalogue.md): its services, and the migrations of its tables |
| `./catalogue/SupplierCosts` | What a product costs, by its suppliers' terms |
| `./catalogue/AudienceSubscriber`, `./catalogue/SupplierProductSubscriber` | What keeps price lists, rules and suppliers' terms to parties and products as they are |
| `./party/PartyDirectory` | [Parties](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/party.md): their services, what policies read of them, and the migrations of their tables |
| `./workflow/Workflow` | [Approvals](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/workflow.md): their services, and the migrations of their tables |
| `./workflow/ApprovalWorkflow` | The workflow and subscribers that escalate an approval that waits too long |
| `./workflow/Engine` | The durable workflow engine, on Postgres and SQLite |
| `./crm/Crm` | [Customer relationships](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/crm.md): their services, the timeline, and the migrations of their tables |
| `./crm/LeadSubscriber`, `./crm/ConsentSubscriber`, `./crm/SegmentSubscriber`, `./crm/ActivitySubscriber`, `./crm/OpportunitySubscriber` | What joins the CRM to merged parties, to its own events and to sales |
| `./invoicing/Invoicing` | [Invoicing](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/invoicing.md): its services, and the migrations of its tables |
| `./invoicing/InvoicingSubscriber` | What joins invoices and credit notes to merged parties |
| `./bills/Bills` | [Bills](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/bills.md): their services, and the migrations of their tables |
| `./bills/BillsSubscriber` | What joins bills to approvals, to purchase orders and to merged parties |
| `./bills/InventoryLink` | What compares bills with what goods came at, for the ledger |
| `./manufacturing/Manufacturing` | [Manufacturing](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/manufacturing.md): its services, and the migrations of its tables |
| `./manufacturing/WorkOrders` | Work orders, which need inventory |
| `./manufacturing/Planning` | Planning runs, which need inventory, and the migrations of their tables |
| `./hr/Hr` | [Human resources](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/hr.md): its services, and the migrations of its tables |
| `./hr/OrgChart`, `./hr/HrSubscriber` | What tells approvals who manages whom, what starts checklists, and what joins employees to merged parties |
| `./payables/Payables` | [Payables](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/payables.md): their services, payees' accounts and payment batches, and the migrations of their tables |
| `./payables/BillsLink` | What makes payables of supplier bills |
| `./payables/PayablesSubscriber` | What takes approvals to payment batches, and joins payables and payees' accounts to merged parties |
| `./payroll/Payroll` | [Payroll](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/payroll.md): its services, and the migrations of its tables |
| `./WebhookInbox` | Which [incoming webhooks](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/webhooks.md) were acted on, and the migration of its table |
| `./SecretStore` | [Secrets](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/secrets.md#in-your-database), each encrypted, and the migration of their table |
| `./dimensions/Dimensions` | [Dimensions](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/dimensions.md): their services, and the migrations of their tables |
| `./imports/Imports` | [Imports](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/imports.md): its services, and the migrations of its tables |
| `./receivables/Receivables` | [Receivables](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/receivables.md): their services, and the migrations of their tables |
| `./receivables/InvoicingLink` | What makes receivables of invoices and credit notes, and says when an invoice is paid |
| `./receivables/SalesLink` | What customers owe, for the credit checks of sales |
| `./receivables/ReceivablesSubscriber` | What joins receivables to merged parties |
| `./assets/Acquisitions` | What makes [assets](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/assets/README.md#from-stock) of stock |
| `./assets/Assets` | [Assets](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/assets.md): its services, and the migrations of its tables |
| `./webhooks/Webhooks` | [Webhooks](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/webhooks.md): its services, and the migrations of its tables |
| `./configurator/Configurator` | [Configurator](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/configurator.md): its services, and the migrations of its tables |
| `./configurator/SalesLink` | The subscriber that [has what was configured and sold made](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/configurator.md#made-to-order) |

See [the guide](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/orm/README.md) for a whole module.

## License

MIT © Thomas Foster
