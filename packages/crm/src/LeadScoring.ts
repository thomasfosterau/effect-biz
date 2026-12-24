/**
 * How promising a lead is, by the host's own rules.
 *
 * {@link layer} adds up the points of the {@link Rule}s that hold. A host
 * with a better way (a model, another service) provides {@link LeadScoring}
 * itself. A lead is scored when it is captured, when the person gets in touch
 * again and when its fields change; `Leads.rescore` does it after the rules
 * themselves have changed.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Num from "effect/Number";
import type * as Lead from "./Lead.js";

/** What a score is made from. */
export type Facts = Pick<
  Lead.Lead,
  "person" | "organisationName" | "email" | "phone" | "source" | "enquiries" | "extensions"
>;

/** Points for a lead of which something holds. */
export interface Rule {
  /** What tells it apart from the others. */
  readonly name: string;
  /** A whole number of points; negative ones count against the lead. */
  readonly points: number;
  /** Whether it holds. */
  readonly when: (facts: Facts) => boolean;
}

/** Scores leads. */
export class LeadScoring extends Context.Service<
  LeadScoring,
  {
    /** The lead's score. */
    readonly score: (
      facts: Facts,
    ) => Effect.Effect<Lead.Score, BizError.Unavailable, Tenancy.TenantContext>;
  }
>()("@effect-biz-crm/LeadScoring/LeadScoring") {}

/**
 * Scores a lead by the points of the rules that hold, kept between 0 and 100.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as LeadScoring from "@thomasfosterau/effect-biz-crm/LeadScoring";
 *
 * const layer = LeadScoring.layer([
 *   { name: "business", points: 30, when: (lead) => Option.isSome(lead.organisationName) },
 *   { name: "referred", points: 40, when: (lead) => lead.source === "referral" },
 *   { name: "keen", points: 20, when: (lead) => lead.enquiries.length > 1 },
 * ]);
 *
 * const score = LeadScoring.LeadScoring.use((scoring) =>
 *   scoring.score({
 *     person: Option.none(),
 *     organisationName: Option.some("Acme Pty Ltd"),
 *     email: Option.none(),
 *     phone: Option.none(),
 *     source: "referral",
 *     enquiries: [],
 *     extensions: {},
 *   }),
 * );
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * console.log(Effect.runSync(score.pipe(Effect.provide(layer), Tenancy.withTenant(tenant)))); // 70
 * ```
 */
export const layer = (rules: ReadonlyArray<Rule>): Layer.Layer<LeadScoring> =>
  Layer.succeed(LeadScoring, {
    score: (facts) =>
      Effect.sync(() =>
        Num.clamp(
          Math.round(
            Num.sumAll(
              Arr.map(
                Arr.filter(rules, ({ when }) => when(facts)),
                ({ points }) => points,
              ),
            ),
          ),
          { minimum: 0, maximum: 100 },
        ),
      ),
  });

/** Scores every lead 0, for a host that ranks them some other way. */
export const layerNone: Layer.Layer<LeadScoring> = layer([]);
