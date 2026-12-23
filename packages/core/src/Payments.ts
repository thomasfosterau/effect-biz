/**
 * `@thomasfosterau/effect-biz/Payments`
 *
 * A vendor-neutral payments core for Effect. It defines:
 *
 * - **Capabilities** — abstract services (`Customers`, `Products`, `Prices`,
 *   `PaymentIntents`, `Subscriptions`, `Refunds`, `CheckoutSessions`,
 *   `BillingPortalSessions`) that programs depend on.
 * - **Domain types** — provider-agnostic entities (`Customer`, `Product`,
 *   `Price`, `PaymentIntent`, `Subscription`, `Refund`, `CheckoutSession`,
 *   `BillingPortalSession`, `Money`).
 * - **Errors** — a neutral error channel (`PaymentsError` and friends).
 * - **Idempotency keys** — `IdempotencyKey`, the branded key a caller passes
 *   on the create and confirm operations to make a retried write safe.
 * - **Stubs** — capability layers whose every call fails with one error
 *   (`Stub`), including the "not configured ≡ down" `Stub.unavailable`.
 *
 * A concrete provider package (e.g.
 * `@thomasfosterau/effect-biz-payments-stripe`) supplies `Layer`s that implement
 * these capabilities. Programs written against this core can therefore run on
 * any provider without modification — the payments analogue of Effect's AI
 * modules: one abstraction, one package per provider.
 *
 * See `Subscription.create` for an example of a program written against the core.
 *
 * @module
 */

export * from "./payments/PaymentsError.js";
export * from "./payments/Page.js";

export * as Enumeration from "./payments/Enumeration.js";
export * as IdempotencyKey from "./payments/IdempotencyKey.js";
export * as Customer from "./payments/Customer.js";
export * as Product from "./payments/Product.js";
export * as Price from "./payments/Price.js";
export * as PaymentIntent from "./payments/PaymentIntent.js";
export * as Subscription from "./payments/Subscription.js";
export * as Refund from "./payments/Refund.js";
export * as CheckoutSession from "./payments/CheckoutSession.js";
export * as BillingPortal from "./payments/BillingPortal.js";
export * as Money from "./payments/Money.js";
export * as Stub from "./payments/Stub.js";
