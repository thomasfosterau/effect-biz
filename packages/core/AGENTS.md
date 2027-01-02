# @thomasfosterau/effect-biz

The foundation every domain module builds on, the vendor-neutral payments core every provider implements, and the domain modules themselves, each a directory of `src/` with its own `AGENTS.md`. Guides: [`docs/core/`](../../docs/core/), and `docs/<module>/` for each module.

## Boundary

This file's rules are the foundation's: `src/*.ts` and `src/payments/`. It imports no domain module (`src/<module>/`) and nothing else from this workspace; the domain modules import it by relative path, and are reached only by their own subpaths, never from the root. Its kernel is `@thomasfosterau/effect-domain` (aggregates, decisions, the staged `Transaction`) with effect-ext's `Query`. No SQL, no vendor SDK or provider vocabulary, no ERP domain vocabulary outside the payments entities. Only `./Authorization` imports the optional peer `@thomasfosterau/effect-auth`, and `./Provider` its types, and only `./JsonApi` the optional peer `@thomasfosterau/effect-jsonapi`. The root `.` entry re-exports the foundation modules as namespaces, and payments as one (`Payments.Customer`, …), but not `./Authorization`, `./Provider`, `./JsonApi`, `./Testing` or `./PaymentsInternal`. The payments `Customer`, `Product` and `Price` are a provider's records, not the ERP's parties or catalogue.

## Invariants

- **Ids** are lower-case UUIDv7 strings, branded per kind, and come only from the `IdGenerator` service.
- **Errors come from `BizError`.** A new tagged error only for a case a caller must branch on; otherwise a `BusinessRuleViolation` with a module-namespaced `code`. No error carries a secret or personal data. A new error adds its row to `BizError.httpStatus` (and `isRetryable` if retryable).
- **Every repository call runs under a tenant** (`TenantContext` in `R`); another tenant's entity is `NotFound`. `TenantContext`, `CompanyContext` and `CurrentActor` are request-scoped and tagged `@effect-leakable-service`.
- **Authorisation** is effect-auth's `Authorizer`: actions are `"resource:action"`, a denial is `Forbidden` with a `DecisionTrace` (never the principal or attribute values), any other failure `Unavailable`.
- **Every command is load → decide (pure) → commit one batch** inside `UnitOfWork.transaction`, which the service (never the caller) opens. Writes are version-guarded; a guard conflict re-runs the whole command from the outermost transaction, and so does the conflict of a version that the command read itself (a repository reports its reads with `UnitOfWork.noteReads`); no other failure of a command is retried, a stale version it was given included, nor is an `Unavailable` store at commit (the batch may have applied). A commit that the store certainly rolled back (`UnitOfWork.RolledBack`) is retried like a conflict. No read-your-writes inside a transaction.
- **Domain events are recorded only through `EventRecorder.record`, inside the command's transaction**, so they commit exactly with the state change. Envelopes carry ids only. Within a version only additive changes; otherwise `DomainEvent.evolve`. Delivery is at least once; a subscriber's committed effects are exactly once (the inbox mark is in its batch). Delivery is leased per (entry, subscriber) and ordered per aggregate, but for a dead letter that is sent again. The outbox's operations on dead letters authorise nothing.
- **Outside the process an event is a CloudEvent** (`./CloudEvent`), a format that consumers store: only additive changes to it. `EventConsumer.receive` refuses an event of a tenant other than the current one, as the event itself is the sender's word; only `receiveFromAnyTenant` believes it.
- **A provider's webhook is acted on through `WebhookInbox.once`**, after its signature is verified. Its marks are apart from `Subscriber.Inbox`, whose entries the outbox's clean-up deletes.
- **A webhook's signature fails closed** (`./WebhookSignature`): the wire format is Standard Webhooks', pinned by its libraries' vector, and a failure says only its reason.
- **A document number is an attribute, never an identity.** Gap-less numbering stages a write guarded by the counter it read; periods are in the company's time zone; the pattern grammar is closed.
- **An entity is `Entity.make`**: its writes are commands of its effect-domain aggregate, run through `Entity.repository`, never a hand-written version check or audit stamp. Kernel failures become `BizError`s there. effect-domain versions start at 0, `audit.version` at 1.
- **An id is unique across tenants**, in memory as in SQL: an insert under another tenant's id is `ConcurrencyConflict`.
- **Repositories** follow `Repository.Port` and pass `./Testing`'s contract suites. Audit fields live in one `audit` member; archive, never delete; an archived entity refuses every command but `restore`. Paging is keyset in a total order (sort keys, then id).
- **An API surface follows [`docs/core/api.md`](../../docs/core/api.md)**: commands are `module.entity.command` on HTTP and RPC, both run one handler, and the context middleware is added last. A new `BizError` also joins `Api.Errors` and gets a `./JsonApi` schema with its `httpStatus`. `Forbidden.trace` never goes on the wire.
- **No `number` for an amount, quantity, price or rate**: `effect/BigDecimal` through `./Decimal`, encoded as canonical decimal strings. Nothing rounds without a `RoundingPolicy`. Pure failures are a `Result`, never a throw.
- **A country's rules live only in that country's directory** (`src/au/`), never in the foundation or a domain module, and none of those imports it. What a country decides is asked of the localisation ports (`./Identifier`, `./Address`, `./HolidayCalendar`, and `./Document`'s `Labels`); a country's directory fills them, and `Localisation.layerDefault` accepts whatever is well formed. A feed from a country's institutions, such as a central bank's rates, is not a rule and stays out. A port's failure names a scheme or a part, never the value.
- **A printed document is data** (`./Document`): a module declares it and fills it from its entity, with every label and written value in it, so that a template looks nothing up. A written value never rounds, and its exact value is beside it. Nothing in `./Document` renders or authorises.
- **Extensions** are stored encoded, checked by the service through `ExtensionRegistry.validate` on every write, and an unregistered namespace is refused.
- **Notes, attachments and the audit trail authorise nothing**: the module that owns the record does, before it calls. Erasing keeps the row and its audit fields; what was written, or the file, is gone. A blob is stored before its attachment commits, under a key made from ids only.
- **The audit trail is written only by `AuditTrail.subscriber`**, from events. An entry holds ids, codes and field names, no personal data.
- **Personal data is annotated** (`PersonalData.annotate`), and never enters a domain event. `PersonalData.redactor` takes out whatever it cannot tell apart: it may remove too much, never too little.
- **A secret is in the host's `SecretStore` alone**, under a reference that holds ids only, and travels as `Redacted`. Whatever needs the port is a service that the host has to provide.
- **What `./Encryption` has written must stay readable**: the format of a ciphertext, the bytes of an owner and each `kind` never change. A new format gets a new prefix, and the old one is still read. The owner is always authenticated, and no algorithm is written here: it is `effect/crypto`'s.
- **Events leave only through a route of `./Forwarding`**, a subscriber with no inbox: what a route sends is redacted unless the host reveals a class, and was decoded by its definition first. A publisher's failure is `Unavailable` (sent again) or `EventRejected` (dead at once).

### Payments

- **Amounts are integer minor units** in the core; providers convert. `Payments.Money.fromMoney` / `toMoney` are the only path to and from the exact `Money`; they never round and always take the provider's minor-unit digits. A currency a caller passes is the branded `Currency`; one a provider returns is a string.
- **Enumerations are lenient** (`Known | Other`): a provider decoder never fails on an unknown value.
- **Hosted sessions never take an amount**, and return a required `url`.
- **`idempotencyKey` only where every provider can honour it**; a provider validates it first and never silently drops it.
- **A new capability** gets a `payments/<Name>.ts` module and a namespace in `Payments.ts` (never a subpath of its own), a `Stub` constructor, and an implementation or stub layer in every provider.
- **`./PaymentsInternal` is semver-exempt**: the helpers providers share, naming no vendor.
- **A provider counts its calls** with `countCall`. No metric's attribute holds a tenant, an id, an amount or personal data.
- **Every exchange is time-boxed**, and a provider's token login is shared (`shareLogin`); a 401 forgets the token.
- **Errors**: every capability method fails only with `PaymentsError`. `PaymentsUnavailable` ("not configured ≡ down") is raised at call time, never while a layer is built.
