# effect-biz

Modular ERP and business-process services for [Effect](https://effect.website), built to be embedded in other applications: parties, the catalogue, sales, purchasing, inventory and payroll, plus the money side (vendor-neutral payments today; the ledger and invoicing to come), each as Effect services and layers.

> [!WARNING]
> This is an experiment and is **not production-ready**: don't use it to handle real money or real business records. It is pre-1.0, largely written with Claude Code, and its API may change at any time.

## Install

```sh
pnpm add effect @thomasfosterau/effect-biz
```

`effect` is a peer. The domain modules also need `@thomasfosterau/effect-auth`, an optional peer. For payments, add a provider too (`@thomasfosterau/effect-biz-stripe`).

## Example

```typescript
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Customer } from "@thomasfosterau/effect-biz/Payments";
import * as StripePayments from "@thomasfosterau/effect-biz-stripe/StripePayments";

const program = Customer.create({ email: "jane@example.com" }); // needs only `Customers`

const layer = StripePayments.layer({ apiKey: Redacted.make("sk_test_...") }).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// Calls Stripe when invoked: `const customer = await createCustomer();`
const createCustomer = () => Effect.runPromise(program.pipe(Effect.provide(layer)));
```

[`examples/host`](examples/host) embeds every module in one Node server, with a database, access policies and the event relay: read it as the integration guide, or run it with `vp run --filter ./examples/host dev`.

## Packages

| Package | What it is |
| --- | --- |
| [`@thomasfosterau/effect-biz`](packages/core) | The foundation, the vendor-neutral payments core and every domain module, each behind its own import path |
| [`@thomasfosterau/effect-biz-orm`](packages/orm) | Stores records in the host's own database (Postgres, D1, SQLite), on effect-orm: every module's storage, and [the SQL foundation](docs/sql/README.md) beneath it |
| [`@thomasfosterau/effect-biz-cloudflare`](packages/cloudflare) | Makes PDFs of printed documents with Cloudflare's browser service, and sends and receives events over Cloudflare Queues |
| [`@thomasfosterau/effect-biz-stripe`](packages/stripe) | The Stripe payments provider, plus generated Stripe resource modules |

## Modules

All in `@thomasfosterau/effect-biz`. The root entry holds the foundation (ids, tenancy, errors, events and outbox, repositories, exact money) and `Payments`. A domain module is imported by its own path, as a namespace of its files (`@thomasfosterau/effect-biz/party`) or one file at a time (`@thomasfosterau/effect-biz/party/Parties`), so an application loads only the modules it uses.

| Path | What it is |
| --- | --- |
| [`./party`](docs/party/README.md) | Parties: the organisations and people a business deals with, and their roles, identifiers, addresses and contacts |
| [`./crm`](docs/crm/README.md) | Customer relationships: leads and turning them into customers, consent to marketing, segments of parties, activities and the timeline, and pipelines of opportunities with forecasts |
| [`./service`](docs/service/README.md) | Support tickets: requests from customers and guests, the conversation about each, who may see it, the queues that share them between teams, how soon they are to be answered, how customers rate the help, and the orders and other records that they are about |
| [`./catalogue`](docs/catalogue/README.md) | The catalogue: units of measure, products and their variants, suppliers' terms, price lists and pricing |
| [`./sales`](docs/sales/README.md) | Sales: quotations, sales orders with credit checks and holds, what of them is fulfilled and invoiced, and returns |
| [`./workflow`](docs/workflow/README.md) | Durable workflows on the host's own Postgres or SQLite, which run for a tenant, start from an event and go on after a restart; process managers, which take a document through several modules and undo their steps when they can't go on; and approvals of any document, with rules, delegation and escalation |
| [`./purchasing`](docs/purchasing/README.md) | Purchasing: requisitions, requests for quotation, purchase orders, receipts and what they are matched against, and replenishment |
| [`./inventory`](docs/inventory/README.md) | Inventory: warehouses and their locations, the stock ledger, reservations, lots and serial numbers, and what stock is worth |
| [`./ledger`](docs/ledger/README.md) | The general ledger: a company's chart of accounts, its journals, the closing of its books, and its profit and loss, balance sheet and cash flow |
| [`./exchange-rates`](docs/exchange-rates/README.md) | Exchange rates: what a tenant converted at and who said so, entered by hand or imported from a published source, for pricing and finance |
| [`./payment-terms`](docs/payment-terms/README.md) | Payment terms: when a document is due, in how many instalments, and what paying early takes off |
| [`./tax`](docs/tax/README.md) | Tax: a company's tax codes and their rates by date, which code a line gets, and the calculation of tax on a document |
| [`./invoicing`](docs/invoicing/README.md) | Invoices and credit notes: what a company bills its customers and takes off again, the tax on it, when it is due, and what it is in the company's own currency |
| [`./bills`](docs/bills/README.md) | Supplier bills and supplier credits: what suppliers charge a company, for orders or anything else, with its tax, when it is to be paid and who approved it |
| [`./templates`](docs/templates/README.md) | HTML templates of printed documents, such as invoices, purchase orders and packing slips, which a host or a company can replace with its own |
| [`./au`](docs/au/README.md) | Australia's rules, for a host that does business there: ABN, ACN, ARBN and tax file number checks, addresses, public holidays by state, GST codes, the GST figures of an activity statement, accounts to start with, bank files for payments, leave rules, the statements that employees are given, the rate for driving, and the port that looks up an ABN |
| [`./manufacturing`](docs/manufacturing/README.md) | Manufacturing: bills of materials, which say what a product is made from, and routings, which say what work that takes and at which work centres, in revisions; work orders, which have some of it made; and planning, which says what to make and buy for all that is promised |
| [`./hr`](docs/hr/README.md) | Human resources: a company's employees, its departments and positions, who reports to whom, the contracts they work under, the leave they have, and the checklists for who starts and leaves |
| [`./payables`](docs/payables/README.md) | What a company owes: a payable for each thing due, what is outstanding of it, when it is due and how late it is; the bank accounts that it pays into; and the batches of payments that it makes |
| [`./payroll`](docs/payroll/README.md) | Payroll: a company's pay calendars and the periods they come to, its pay items, what each employee is paid in a period, and the rules of a country that say how it is treated |
| [`./dimensions`](docs/dimensions/README.md) | Dimensions: what a business tells its figures apart by, such as cost centres, departments and projects, their values, and the rules that give them to the lines of documents |
| [`./imports`](docs/imports/README.md) | Data imports: files of records read, checked in a dry run, and saved through each module's own service, once however often they are run |
| [`./receivables`](docs/receivables/README.md) | What customers owe a company and what they have paid: a receivable for each thing due, what is set against it, and how late it is |
| [`./assets`](docs/assets/README.md) | The assets a company keeps: what each is, where it is, who has it and what state it is in |
| [`./webhooks`](docs/webhooks/README.md) | Outgoing webhooks: the endpoints that a tenant registers to be told of its events, signed deliveries with retries, and the log of them |
| [`./configurator`](docs/configurator/README.md) | Configurable products: what can be chosen about a product that is made to order, the rules between choices, and the price, the bill of materials and the routing that they come to |

## Docs

Guides are in [`docs/`](docs) (one directory per module or package) and each export's doc comment; the design is in [docs/architecture.md](docs/architecture.md). See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) to contribute, [docs/PUBLISHING.md](docs/PUBLISHING.md) for releases and [docs/SECURITY.md](docs/SECURITY.md) to report a vulnerability.

## License

[MIT](LICENSE.md)
