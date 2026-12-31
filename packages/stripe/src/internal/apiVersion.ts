/**
 * The Stripe API version every request follows, in a module of its own so
 * that `StripePayments` and `StripeHttp` re-export it from one place.
 *
 * @module
 */

import { API_VERSION } from "@distilled.cloud/stripe/ApiVersion";

/**
 * The Stripe API version every capability layer and resource module pins in
 * `Stripe-Version` unless configured: the one the pinned
 * `@distilled.cloud/stripe` release's schemas are generated from
 * (`2026-12-16.endive` for `1.0.0-rc.25`). It moves whenever this package
 * moves its Distilled pin, so create the webhook endpoints whose events a
 * program reads at this version.
 */
export const DISTILLED_API_VERSION = API_VERSION;
