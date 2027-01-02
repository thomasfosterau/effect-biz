# @thomasfosterau/effect-biz

**Disclaimer:** This is an experiment. Don't use it in production.

The foundation of effect-biz: the identifiers, error channel, tenancy context, repository conventions, the unit of work, domain events with their transactional outbox and idempotent subscribers, and exact numbers (decimals, rounding, quantities, rates, money) every effect-biz domain module builds on, and the vendor-neutral payments core (`@thomasfosterau/effect-biz/Payments`).

## Install

```sh
pnpm add effect @thomasfosterau/effect-biz
```

`effect` is a peer (`^4.2.0`): your application owns the single copy. [`@thomasfosterau/effect-domain`](https://github.com/thomasfosterau/effect-domain) (the domain kernel) and `@thomasfosterau/effect-ext` (its query language) are dependencies. [`@thomasfosterau/effect-auth`](https://www.npmjs.com/package/@thomasfosterau/effect-auth) (`>=0.13.0 <0.21.0`) is an optional peer, needed only for `./Authorization` and the domain modules, and so is [`@thomasfosterau/effect-jsonapi`](https://www.npmjs.com/package/@thomasfosterau/effect-jsonapi) (`^0.33.0`), needed only for `./JsonApi` and the domain modules' `HttpApi` and `Client`.

## Example

```ts
import { BigDecimal, Result } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";

const total = Money.make(Decimal.make("100"), Currency.make("AUD"));

// Split exactly: the parts sum to the total.
const parts = Money.allocate(
  total,
  [Decimal.make("1"), Decimal.make("1"), Decimal.make("1")],
  Money.halfEven(total.currency),
);
console.log(Result.isSuccess(parts) && parts.success.map((part) => BigDecimal.format(part.amount))); // ["33.34", "33.33", "33.33"]
```

## Domain modules

Each is imported by its own path, whole (`@thomasfosterau/effect-biz/party`) or a file at a time (`@thomasfosterau/effect-biz/party/Parties`). The root entry holds none of them. Their guides list their entry points.

| Path | Purpose |
| --- | --- |
| [`./party`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/party/README.md) | The organisations and people a business deals with. |
| [`./crm`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/crm/README.md) | Leads, consent, segments, activities and opportunities. |
| [`./service`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/service/README.md) | Support tickets. |
| [`./catalogue`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/catalogue/README.md) | Units, products, suppliers' terms and pricing. |
| [`./sales`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/sales/README.md) | Quotations, sales orders, invoicing and returns. |
| [`./purchasing`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/purchasing/README.md) | Requisitions, requests for quotation, purchase orders, receipts and what bills are matched against, and replenishment. |
| [`./workflow`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/workflow/README.md) | Durable workflows and approvals. |
| [`./templates`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/templates/README.md) | HTML templates of printed documents. |
| [`./au`](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/au/README.md) | Australia's rules: its identifiers, addresses and public holidays, GST codes and activity statement, accounts to start with, the statements that employees are given, the rate for driving, and the port that looks up an ABN. |

## Entry points

Each module of the foundation is its own subpath. Guides are in [`docs/core`](https://github.com/thomasfosterau/effect-biz/tree/trunk/docs/core).

| Subpath | Purpose | Guide |
| --- | --- | --- |
| `./Id` | Branded UUIDv7 identifiers and the `IdGenerator` service. | [Identifiers and errors](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/ids-and-errors.md) |
| `./BizError` | The shared tagged errors, `isRetryable` and `httpStatus`. | [Identifiers and errors](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/ids-and-errors.md) |
| `./Tenancy` | The tenant and company a call acts for: `TenantContext`, `CompanyContext`, `withTenant`, `withCompany`. | [Tenancy](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/tenancy.md) |
| `./Company` | Companies (legal entities) and their tenant-scoped repository port. | [Tenancy](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/tenancy.md) |
| `./Actor` | Who is acting: the `CurrentActor` a command records. | [Tenancy](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/tenancy.md) |
| `./Authorization` | Authorisation through effect-auth's `Authorizer`: `authorize(action, resource)` (a denial is `Forbidden`), action catalogues and the model, resolver composition, the `CurrentActor` from the `CurrentPrincipal`, and `layerPermissive` for tests. Needs the optional peer `@thomasfosterau/effect-auth`. | [Authorisation](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/authorization.md) |
| `./Api` | What every module's HTTP and RPC surfaces share: the host's `RequestContext`, the RPC context middleware, the error channel and list requests. | [HTTP and RPC APIs](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/api.md) |
| `./JsonApi` | The JSON:API conventions: `BizError`s as error documents, the HTTP context middleware, idempotency keys, list parameters and links. Needs the optional peer `@thomasfosterau/effect-jsonapi`. | [HTTP and RPC APIs](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/api.md) |
| `./Repository` | The repository conventions: the tenant-scoped, version-guarded `Port` every domain repository has. | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md) |
| `./Entity` | An entity as an effect-domain type and aggregate (`make`), and the repository every store builds from it (`repository`, with `execute` for the entity's own commands). | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md) |
| `./Audit` | `AuditFields` (created / updated at and by, `version`, `archivedAt`), stamped from `Clock` and the `CurrentActor`. | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md) |
| `./Query` | A typed filter and sort spec (`eq`, `in`, `range`, `search`, `archived`, `sort`) and its pure interpreter. | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md) |
| `./Page` | Cursor paging: `Page<A>`, opaque keyset cursors and the `limit` bounds. | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md) |
| `./Memory` | The tenant-partitioned in-memory store in-memory repository layers are built on. | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md) |
| `./UnitOfWork` | The transaction boundary of a command: staged, version-guarded writes committed as one batch, retried from load on a conflict. | [Unit of work](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/unit-of-work.md) |
| `./NumberSequence` | Document numbering: per-company sequences with a token pattern, padding and a reset period in the company's time zone; `next` takes a number in the command's unit of work (gap-less) or at once (gaps allowed). | [Document numbering](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/numbering.md) |
| `./DomainEvent` | Defining events and their versions (`make`, `evolve` with an upcaster), the JSON-safe `Envelope`, correlation and causation. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./EventRecorder` | `record`: stages an event into the outbox within the command's unit of work, its envelope filled from the context. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./Outbox` | The outbox port: staged `append`, lease-based `claimBatch`, `markDispatched`, `markFailed`; `undelivered`, `deadLetters`, `redeliver`, `discard`, `forget`; `layerMemory`. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./Subscriber` | Named handlers run exactly once per event through the `Inbox`, under the event's tenant and correlation. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./Dispatcher` | The relay: per-subscriber, per-aggregate ordered delivery with backoff and dead letters; `runOnce`, `drain`, a scoped relay layer. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./CloudEvent` | The wire format of an event outside the process: CloudEvents 1.0 JSON, and back. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./EventConsumer` | A handler for events that arrive as CloudEvents, once each. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./EventPublisher` | The port over what carries events out of the process: a queue, a broker, a webhook sender. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./Forwarding` | Routes that forward chosen events to a publisher, through the dispatcher, without personal data. | [Domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md) |
| `./WebhookInbox` | `once`: acts once on each event a provider sends by webhook, however often it is delivered. | [Incoming webhooks](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/webhooks.md) |
| `./WebhookSignature` | Signs webhooks and checks their signatures, as Standard Webhooks has it. | [Incoming webhooks](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/webhooks.md#check-the-signature) |
| `./Report` | Declaring a report's dimensions and measures, its typed requests, and the subscriber and rebuild that write its facts. | [Reports](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/reports.md) |
| `./Notes` | Plain-text and Markdown notes on any record: `add`, `edit`, `list`, `erase`. | [Notes, attachments and the audit trail](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/records.md) |
| `./Attachments` | Files on any record, checked against their SHA-256 when read. | [Notes, attachments and the audit trail](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/records.md) |
| `./BlobStore` | The port over the host's file storage. | [Notes, attachments and the audit trail](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/records.md) |
| `./AuditTrail` | What happened to a record, built from its domain events by one subscriber. | [Notes, attachments and the audit trail](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/records.md) |
| `./Retention` | `purge`: erases every note and attachment on the records given. | [Notes, attachments and the audit trail](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/records.md) |
| `./DimensionSet` | What a line of a document or a journal is told apart by beside its account, such as a cost centre or a project. | [Journals](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/ledger/README.md#journals-ledgerjournals) |
| `./DocumentDimensions` | The port that settles the dimensions of a document's lines as it is committed to. | [Dimensions](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/dimensions/README.md#in-the-modules-documents) |
| `./SecretStore` | The port over the host's encrypted store of secrets. | [Secrets](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/secrets.md) |
| `./Encryption` | The port that encrypts a value for the record it is kept for, and an implementation over your own keys. | [Secrets](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/secrets.md#in-your-database) |
| `./EntityRef` | A record of any module, by its kind and id. | [Notes, attachments and the audit trail](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/records.md) |
| `./Testing` | The repository, unit-of-work, events, numbering, records, blob-store and webhook-inbox contract suites every implementation runs, runner-agnostic, and `httpClient`, an in-process client of an HTTP API. | [Repositories](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/repositories.md), [unit of work](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/unit-of-work.md), [domain events](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/events.md), [document numbering](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/numbering.md) |
| `./Localisation` | The localisation ports together: what a locale package exports (`Locale`), `layer` over the locales a host lists, `layerDefault` without one. | [Localisation](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/localisation.md) |
| `./Document` | The data of printed documents: what each has (`define`), written in a locale (`writer`) with exact values beside their text, and the `Branding` and `Labels` ports. | [Printed documents](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/documents.md) |
| `./Identifier` | Identifiers under a scheme (`AU.ABN`), normalised and validated through `IdentifierSchemes`. | [Localisation](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/localisation.md) |
| `./Address`, `./Country` | Postal addresses, validated and printed through `AddressFormats`; ISO 3166-1 country codes. | [Localisation](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/localisation.md) |
| `./HolidayCalendar`, `./CalendarDate` | Working days and public holidays of a region; a day with no time or zone. | [Localisation](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/localisation.md) |
| `./Extension` | A host's own typed fields on an entity: `make`, and the `ExtensionRegistry` writes are checked against. | [Extension fields](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/extensions.md) |
| `./PersonalData` | Marking the fields that hold personal data, and finding them. | [Extension fields](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/extensions.md) |
| `./Decimal` | Exact decimals (`BigDecimal`) and their canonical string codec. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./Rounding` | Rounding policies, required wherever a value is rounded. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./Quantity` | Exact quantities. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./Percentage`, `./Rate` | Exact percentages and rates. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./Currency` | ISO 4217 currency codes and the minor-unit table. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./Money` | Exact money: arithmetic, rounding and allocation within one currency. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./ExchangeRate` | Exchange rates: the `ExchangeRates` port, a layer over the rates given, and `convert`. | [Exact numbers](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/exact-numbers.md) |
| `./Payments` | The vendor-neutral payments core: capabilities, entities, `Money`, `Page`, errors, `IdempotencyKey`, `Stub`. | [Payments](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/payments.md), [errors](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/payments-errors.md), [retrying a write](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/retrying-writes.md), [stubs](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/stubs.md), [modules](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/payments-modules.md) |
| `./PaymentsInternal` | Helpers shared by the providers. Internal, exempt from semver. | [Internal](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/core/internal.md) |

Payments providers: [`@thomasfosterau/effect-biz-stripe`](https://www.npmjs.com/package/@thomasfosterau/effect-biz-stripe).

## Links

- [Repository and issues](https://github.com/thomasfosterau/effect-biz)
- [All guides](https://github.com/thomasfosterau/effect-biz/tree/trunk/docs)

## License

MIT © Thomas Foster
