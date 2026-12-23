import { describe, expect, expectTypeOf } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type { CreateWebhookEndpointRequestApiVersion } from "@distilled.cloud/stripe/stripe";
import { Stripe } from "stripe";
import { installedVersion } from "../scripts/distilled.ts";
import { DISTILLED_API_VERSION } from "../src/StripePayments.ts";

/**
 * The capability layers pin `Stripe-Version` to the API version the pinned
 * Distilled release is generated from. Distilled exposes no such constant, so this table records it
 * per release: the `version` of the `com.stripe.api#Stripe` service in
 * `packages/stripe/.generated-specs/stripe.json` at the release's commit in
 * alchemy-run/distilled (`063c844c` for `1.0.0-rc.15`). From `1.0.0-rc.18` the
 * spec is the `info.version` of `specs/openapi.spec3.sdk.json` in the
 * `packages/stripe/specs/spec-mirror-stripe` submodule at the release commit
 * (`fa243232`, submodule `e89a05bc`, for `1.0.0-rc.18`; `76335549`, submodule
 * `30df269f`, for `1.0.0-rc.20`).
 */
const FOLLOWED = HashMap.make(
  ["1.0.0-rc.18", "2026-09-30.endive"],
  ["1.0.0-rc.20", "2026-10-28.endive"],
);

layer(NodeServices.layer)("DISTILLED_API_VERSION", (it) => {
  it.effect("is the API version the installed Distilled release is generated from", () =>
    Effect.gen(function* () {
      const installed = yield* installedVersion;
      const followed = Option.getOrUndefined(HashMap.get(FOLLOWED, installed));
      expect(
        DISTILLED_API_VERSION,
        `@distilled.cloud/stripe ${installed} is installed, but the API version it is generated ` +
          `from is not recorded. Look it up (the com.stripe.api#Stripe service's version in ` +
          `packages/stripe/.generated-specs/stripe.json at its release commit), then update ` +
          `DISTILLED_API_VERSION in src/internal/apiVersion.ts and the FOLLOWED table in this ` +
          `file together, and check that the fields src/internal/mapping.ts reads still exist.`,
      ).toBe(followed);
    }),
  );
});

describe("the API versions of the types", () => {
  it("is a version Distilled's own types know", () => {
    expectTypeOf<typeof DISTILLED_API_VERSION>().toExtend<CreateWebhookEndpointRequestApiVersion>();
  });

  // The optional `stripe` peer types `Webhook.constructEvent*`'s `Stripe.Event`
  // at the SDK's own API version, so the dev pin (`catalog:` in
  // pnpm-workspace.yaml) follows DISTILLED_API_VERSION too: on a
  // Distilled bump, move it, and the `catalogs.peers` range, to the stripe-node
  // release for the new version.
  it("is the API version of the installed stripe SDK", () => {
    expect(Stripe.API_VERSION).toBe(DISTILLED_API_VERSION);
    expectTypeOf<typeof Stripe.API_VERSION>().toEqualTypeOf<typeof DISTILLED_API_VERSION>();
  });
});
