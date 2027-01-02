# Providers

effect-biz describes a business; it does not decide where that is kept. An application calls an abstract service, such as the [ledger](../ledger/README.md)'s `Journals`, and a **provider** supplies it: one keeps it in your database, another passes it on to somebody else's system.

> [!NOTE]
> The [payments core](payments.md), the ledger and [inventory](../inventory/README.md) are built this way. The other domain modules are not yet: their services come with a layer over repositories of your choice.

## What a service promises (`./Provider`)

The service is the interface, and there is no other: a provider has no repository to fill in. Each has a `make` that turns a provider's `Implementation` into the service. It checks the input and asks the `Authorizer` first, so a provider is only ever called by somebody who may, with input that is well formed.

```ts
import { Effect, Layer } from "effect";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";

const unsupported = (feature: string) =>
  Effect.fail(new BizError.Unsupported({ service: "Example", feature }));

export const layer = Layer.effect(
  Balances.Balances,
  Balances.make({
    trialBalance: () => unsupported("trial balance"), // ask your ledger here
    byDimension: () => unsupported("dimensions"),
    activity: () => unsupported("activity"),
  }),
);

console.log(Layer.isLayer(layer)); // true
```

- **For one company.** Every call is for the current company (`Tenancy.CompanyContext`), so that a host can give each company a provider of its own ([`./ledger/Providers`](../ledger/README.md#a-provider-for-each-company-ledgerproviders)).
- **Ids are the provider's** (`Id.opaque`). One it does not know is `NotFound`.
- **What it cannot do** is `BizError.Unsupported`, for part of a service. A provider that has nothing for a whole service leaves its layer out, and an application that needs it does not compile.
- **Nothing is stored together.** A provider may be on the other side of a network, so a command of one module and a call of another's provider are never one transaction. Call a provider from a subscriber to your own event, with a key that makes a repeat harmless.

## Revisions (`./Revision`)

An entity says which state it was read at in `revision`, as an ETag does: text that means something to its provider alone. Send it back with a command, and the command is a `ConcurrencyConflict` if the entity has changed since. Leave it out to change whatever there is.

A provider that cannot compare them says so with `comparesRevisions: false`, and gives `None`. A command that is sent one there is `Unsupported`, rather than one that quietly protects nobody.

Over HTTP, a resource's revision is `meta.revision`, or `null` where there is none. Send back what you read.

## Testing a provider

A module that has providers has a contract suite, such as `./ledger/Testing`: cases that every provider passes, whatever it keeps things in. Run them over yours.
