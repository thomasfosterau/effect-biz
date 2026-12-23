# Payments

The vendor-neutral payments core. See also [errors](payments-errors.md), [retrying a write safely](retrying-writes.md), [stubs](stubs.md) and [the module reference](payments-modules.md).

A vendor-neutral payments core for Effect, under `@thomasfosterau/effect-biz/Payments` (the barrel) and `@thomasfosterau/effect-biz/Payments.<Module>` (one module each).

Write your payment workflows against provider-agnostic capabilities, and choose the provider at the edge of your application by the layer you provide: [`@thomasfosterau/effect-biz-payments-stripe`](https://www.npmjs.com/package/@thomasfosterau/effect-biz-payments-stripe) today. It is the payments analogue of Effect's AI modules: one abstraction, one package per provider.

Add a provider package to run a program.

## Usage

A program depends only on the **capabilities** it uses; it never imports a provider:

```typescript
import { Effect } from "effect";
import * as Customer from "@thomasfosterau/effect-biz/Payments.Customer";
import * as Subscription from "@thomasfosterau/effect-biz/Payments.Subscription";

// Effect<{ customer, subscription }, PaymentsError, Customers | Subscriptions>
const onboard = (email: string, priceId: string) =>
  Effect.gen(function* () {
    const customer = yield* Customer.create({ email });
    const subscription = yield* Subscription.create({
      customer: customer.id,
      items: [{ price: priceId }],
    });
    return { customer, subscription };
  });
```

Run it by providing a provider's layer, for example `StripePayments.layer` from `@thomasfosterau/effect-biz-payments-stripe`. Swapping providers means swapping the layer, not the program.

Providers may implement only the capabilities they support (Stripe implements every one). The type system enforces this: a program that needs a capability the provided layer doesn't supply does not type-check. An individual operation a provider lacks fails with `PaymentInvalidRequestError`; each provider's documentation lists them.

## Capabilities

Each resource is an abstract Effect service (a `Context.Service`). A program that calls `Customer.create(...)` requires the `Customers` capability in its environment, and nothing more.

| Module | Capability | Operations |
| --- | --- | --- |
| `Customer` | `Customers` | `create`, `retrieve`, `update`, `del`, `list` |
| `Product` | `Products` | `create`, `retrieve`, `update`, `del`, `list` |
| `Price` | `Prices` | `create`, `retrieve`, `update`, `list` |
| `PaymentIntent` | `PaymentIntents` | `create`, `retrieve`, `update`, `confirm`, `cancel`, `list` |
| `Subscription` | `Subscriptions` | `create`, `retrieve`, `update`, `cancel`, `list` |
| `Refund` | `Refunds` | `create`, `retrieve`, `update`, `list` |
| `CheckoutSession` | `CheckoutSessions` | `create` (a hosted checkout page → its `url`) |
| `BillingPortal` | `BillingPortalSessions` | `create` (a hosted billing portal page → its `url`) |

Every operation returns `Effect<Entity, PaymentsError, Capability>`. List operations return a neutral `Page<Entity>` (`{ data, hasMore, nextCursor }`, where `nextCursor` is an `Option<string>`; request the next page by passing its value as `startingAfter`, with the same `limit` and filters); deletions return `Deleted` (`{ id, deleted: true }`).

### Hosted checkout and billing portal

`CheckoutSession.create` and `BillingPortal.create` return an entity whose `url` you redirect the buyer to. A checkout never takes an amount: it names the provider's price ids (`lineItems`, at least one), so the buyer pays the price's amount. `mode` is `"payment"` or `"subscription"` (which also takes `subscriptionMetadata`, stored on the subscription the checkout creates).

```typescript
import { Effect } from "effect";
import * as BillingPortal from "@thomasfosterau/effect-biz/Payments.BillingPortal";
import * as CheckoutSession from "@thomasfosterau/effect-biz/Payments.CheckoutSession";

// Effect<string, PaymentsError, CheckoutSessions>
const checkout = (customer: string, priceId: string) =>
  CheckoutSession.create({
    mode: "subscription",
    customer,
    lineItems: [{ price: priceId }],
    successUrl: "https://example.com/billing?checkout=success",
    cancelUrl: "https://example.com/pricing",
  }).pipe(Effect.map((session) => session.url));

// Effect<string, PaymentsError, BillingPortalSessions>
const portal = (customer: string) =>
  BillingPortal.create({ customer, returnUrl: "https://example.com/account" }).pipe(
    Effect.map((session) => session.url),
  );
```

## Domain types

Entities are provider-agnostic `effect/Schema` classes: `Customer`, `Product`, `Price`, `PaymentIntent`, `Subscription`, `Refund`, `CheckoutSession`, `BillingPortalSession` and `Money`. They contain only fields that are meaningful across providers, in a normalized shape (`camelCase`, neutral status enums). **Amounts are always in the smallest currency unit** (`2000` = $20.00), and currencies are lower-case ISO 4217 codes (`"usd"`). A currency you pass is the branded `Currency` of `./Payments.Money`: `Currency.make("usd")` for a literal, or decode input with the schema. A currency a provider returns is a plain string.

Status and type enums are lenient: each is the known literals plus `Other` (`{ _tag: "Other", raw }`), carrying a provider value the library does not model, so an unexpected value never fails a whole list page. Match exhaustively with a case for `Other` (`Enumeration.isOther`). Each module exports the enum twice: `Known<Name>` (the literals, the type a request filter takes) and `<Name>` (the lenient union, the type of the entity field): `PaymentIntent.PaymentStatus`, `Subscription.SubscriptionStatus`, `Refund.RefundStatus`, `Price.PriceType` and `Price.RecurringInterval`. `CheckoutSession.CheckoutMode` is a request input and stays closed.

### Charging an exact amount

An invoice total is core's exact [`Money`](exact-numbers.md), not the payments one. `fromMoney` and `toMoney` (`./Payments.Money`) convert between them, and neither rounds: an amount with too many digits fails with `core.money-scale`, and one outside the safe-integer range with `core.money-range`.

Both take the provider's own minor-unit digits, because providers depart from ISO 4217: Stripe takes 5 ISK as `500`, where ISO gives the króna no minor unit. Pass `StripePayments.minorUnits` with Stripe. `Currency.minorUnits`, the ISO table, is right only for a provider that follows ISO throughout.

```typescript
import { Result } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as PaymentIntent from "@thomasfosterau/effect-biz/Payments.PaymentIntent";
import * as PaymentsMoney from "@thomasfosterau/effect-biz/Payments.Money";
import * as StripePayments from "@thomasfosterau/effect-biz-payments-stripe/StripePayments";

const total = Money.make(Decimal.make("5"), Currency.make("ISK"));

const charge = PaymentsMoney.fromMoney(total, StripePayments.minorUnits);
console.log(Result.map(charge, ({ amount, currency }) => [amount, currency])); // success([500, "isk"])

// Effect<PaymentIntent, PaymentsError, PaymentIntents>, once the conversion succeeds.
const intent = Result.map(charge, ({ amount, currency }) =>
  PaymentIntent.create({ amount, currency }),
);
```

`toMoney` takes a payments `Money` or any entity with an `amount` and a `currency`, such as a `PaymentIntent` or a `Refund`, and fails with `core.invalid-currency` when the provider's currency is not a three-letter code.
