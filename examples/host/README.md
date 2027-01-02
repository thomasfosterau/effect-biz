# Example host

An application that embeds every effect-biz module: one Node HTTP server, one database, one event relay. It is the integration guide, and its tests keep it working. Copy what you need from it; it is not published.

> [!WARNING]
> It believes whoever a request says it is from. It listens on `127.0.0.1` alone; don't serve it to anybody.

## Run it

From the root of the repository:

```sh
vp install
vp run --filter ./examples/host dev
```

It serves the API's documentation on <http://localhost:3000/docs>. The database is a new SQLite file each time, already holding a demo tenant: two companies, three products, stock of each, a customer and a supplier.

| Variable | What it does |
| --- | --- |
| `PORT` | The port: 3000 by default |
| `DATABASE_FILE` | A SQLite file to keep |
| `DATABASE_URL` | A Postgres database to use instead |
| `ENCRYPTION_KEY` | What [secrets](../../docs/core/secrets.md) are encrypted with (`openssl rand -base64 32`): a new one each time by default, so set it with either of those |

`vp run --filter ./examples/host seed` puts the demo tenant in a database you name with either, without serving it. `dev` does so too when it isn't there.

## Make a request

Three headers say who a request is from, in place of a sign-in:

| Header | Values |
| --- | --- |
| `x-tenant-id` | `0190a6e4-1c2d-7abc-8def-000000000001` |
| `x-company-id` | `0190a6e4-1c2d-7abc-8def-0000000000a1` (Australia) or `…0000000000b1` (New Zealand) |
| `x-user-id` | `ana` (admin), `lee` or `kim` (staff), `sam` (a customer's contact), `website` (its forms) |

A quotation, as Lee, with [jq](https://jqlang.org):

```sh
api=http://localhost:3000
as_lee=(-H "x-tenant-id: 0190a6e4-1c2d-7abc-8def-000000000001"
        -H "x-company-id: 0190a6e4-1c2d-7abc-8def-0000000000a1"
        -H "x-user-id: lee" -H "content-type: application/vnd.api+json")

customer=$(curl -s "${as_lee[@]}" "$api/parties?role=customer" | jq -r '.data[0].id')
desk=$(curl -s "${as_lee[@]}" "$api/products" |
  jq -r '.data[] | select(.attributes.name == "Oak desk") | .attributes.variants[0].id')

curl -s "${as_lee[@]}" "$api/quotations" -d @- <<JSON | jq '.data.attributes | {number, status, totals}'
{ "data": { "type": "quotations", "attributes": {
    "customerId": "$customer",
    "lines": [{ "variantId": "$desk", "quantity": { "amount": "2", "unit": "EA" } }] } } }
JSON
```

[tests/suite.ts](tests/suite.ts) takes one from there to a shipment and its invoice, with a typed client made from the API's definition. The same services are at `/rpc`, for a client of `HostRpcs`.

## How it fits together

| File | What it shows |
| --- | --- |
| [Database.ts](src/Database.ts) | One client, and every module's tables created before anything reads them |
| [Services.ts](src/Services.ts) | Every service over that database, and the ports the host answers |
| [Access.ts](src/Access.ts) | Whom a request acts for, and the policies over every module's actions |
| [SalesApprovals.ts](src/SalesApprovals.ts) | One module's port filled by another: a low price waits for an approval |
| [BankFiles.ts](src/BankFiles.ts) | The file that a batch of payments is exported as: direct entry (ABA) for the Australian company, and a layout of its own for the other |
| [Secrets.ts](src/Secrets.ts) | Signing keys in the database, encrypted with a key that is not |
| [Webhooks.ts](src/Webhooks.ts) | The events that a tenant can have sent to its own systems, and what sends them |
| [Modules.ts](src/Modules.ts) | The modules, each with a file in `src/modules/`: who may do what, its subscribers, its events in the audit trail, and its numbers, approvals and accounts in the demo data |
| [Events.ts](src/Events.ts) | The relay, the subscribers that join modules together, and the durable workflows |
| [HttpApis.ts](src/HttpApis.ts), [Rpcs.ts](src/Rpcs.ts) | Every module's groups in one JSON:API and one RPC group |
| [Pages.ts](src/Pages.ts) | Invoices and purchase orders as web pages, which a browser prints |
| [Host.ts](src/Host.ts) | The three above in one layer, over whichever database and server it is given |
| [Seed.ts](src/Seed.ts) | What a new tenant needs: companies, numbering, approval policies, prices, a warehouse with stock in it, a chart of accounts, tax codes, exchange rates, payment terms, dimensions, who works there and under whom, how they are paid, and a laptop that one of them has |
| [main.ts](src/main.ts) | The process |

Leaving a service out is a compile error that names it. Leaving a subscriber out is not, so go through each module's guide in [docs/](../../docs).

## Before a real one

- **Sign-in.** Fill `Api.RequestContext` from your own sessions or tokens. Keep its checks that the user belongs to the tenant and the company is the tenant's.
- **Tax.** The Australian company starts with [core's GST codes and accounts](../../docs/au/gst.md). For New Zealand, [Seed.ts](src/Seed.ts) has one rate as an example. Check your own country's, and its other codes, before anybody relies on them.
- **Policies.** These let staff do almost anything but close the books, change how things are taxed or what figures are told apart by, pay a customer back, and see or change who works there, in any of the tenant's companies. A list covers all of the companies unless its query names one.
- **Repeated requests.** `Idempotency.memoryStore` forgets when the process ends, and is not shared between processes.
- **Paying.** [BankFiles.ts](src/BankFiles.ts) pays from an account that is made up. Give it your own, with [what your bank tells you](../../docs/au/bank-files.md), or write the layout that your bank takes.
- **Files.** `BlobStore.layerMemory` keeps attachments in memory: use a bucket or a directory.
- **Jobs.** Nothing here runs on a timer but the relay. Schedule `Quotations.expireDue`, `Activities.raiseReminders` and `SqlOutbox.purge` for each tenant, `purge` of `WebhookDeliveryQueue` for all of them at once, and `Stocktakes.openDue` for each company that counts in cycles. To let a company have [one journal a day](../../docs/inventory/ledger.md#one-journal-a-day) of its stock, mount `DailyJournals` and schedule `LedgerLink.postDays` too. A company that had stock before you mounted `StockReports` needs `StockReports.rebuildMovements` [once](../../docs/inventory/reports.md#setting-it-up), and one that had orders before `SalesReports` needs [`SalesReports.rebuildBookings`](../../docs/sales/reports.md#setting-it-up).
- **Ports.** Exchange rates are entered by hand: fill `RateSource` to import them from whoever publishes yours. Nothing answers what a carrier charges.
- **Leave.** `LeaveRules` has [Australia's](../../docs/au/leave.md), and one more as an example: give it those of the other countries and the agreements that your companies are under. Nothing accrues leave by itself: call `LeaveLedger.accrue` with each pay run, or on a schedule ([HR](../../docs/hr/leave.md)). Only admins ask for leave, as no user here is known to be an employee: write a policy that lets each ask for their own, on `LeaveAccount::"<employee id>"`.
- **Payroll.** It has pay calendars, pay items and what each employee is paid, and no country's rules. Give yours to `PayrollRules.layer` before you ask how an item is taxed, or keep what an employee declared ([payroll](../../docs/payroll/README.md#the-rules-of-a-country)).
- **Tickets.** Schedule `TicketTargets.announceDue` every few minutes, for each company that answers them. No public holidays are known, so tickets fall due on them: give `Localisation.layer` your calendars.
- **Tax numbers.** It keeps none of its employees'. To keep them, provide `Hr.layerTaxNumbers` ([HR](../../docs/orm/hr.md#tax-numbers)).

Of finance, only the [ledger](../../docs/ledger/README.md), [exchange rates](../../docs/exchange-rates/README.md), [payment terms](../../docs/payment-terms/README.md), [tax](../../docs/tax/README.md), [invoices](../../docs/invoicing/README.md), [supplier bills](../../docs/bills/README.md), [what is owed for them](../../docs/payables/README.md), and [what customers owe and have paid](../../docs/receivables/README.md) are built yet, kept in this host's database by [`@thomasfosterau/effect-biz-orm`](../../docs/orm/README.md). An order's shipment asks for an invoice, which is [drafted](../../docs/invoicing/sales.md) for staff to issue. [Invoices](../../docs/invoicing/ledger.md), [what customers paid](../../docs/receivables/ledger.md), [bills](../../docs/bills/ledger.md), [the payments of them](../../docs/payables/ledger.md) and [what stock is worth](../../docs/inventory/ledger.md) are posted to the accounts that [the modules' files](src/modules) map. Nothing takes a payment online here: see the [payments guide](../../docs/core/payments.md).

## Adding a module

Once a module is merged, give it a file in `src/modules/` (its actions, its subscribers, and the numbers, approvals and accounts that a tenant needs of it), and a line in each of `Modules.ts`, `Database.ts` (its tables), `Services.ts` (its stores and services), `HttpApis.ts` and `Rpcs.ts`. Add the rest of its demo data to `Seed.ts`, and a case to `tests/suite.ts` when it joins the flow from a quotation to a shipment.

`vp run --filter ./examples/host test:unit` runs the tests on SQLite, and `test:pg` on the scratch Postgres `EFFECT_BIZ_PG_URL` names.
