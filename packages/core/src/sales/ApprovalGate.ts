/**
 * The port that says whether somebody else must approve a step first, such as
 * sending a quotation at a low price. A host fills it with its approvals.
 *
 * A step that waits for approval is refused with `sales.approval-pending`, and
 * is asked for again once the approval is given.
 *
 * See {@link layerOpen} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as BizError from "../BizError.js";
import type * as Money from "../Money.js";
import type * as Actor from "../Actor.js";
import type * as Tenancy from "../Tenancy.js";

/** A step that may need approval. */
export interface Request {
  /**
   * The step: sending a quotation with a price below what staff may give,
   * releasing an order's hold, or approving a return.
   */
  readonly step: "send-quotation" | "release-hold" | "approve-return";
  /** The kind of document: `"Quotation"`, `"SalesOrder"` or `"SalesReturn"`. */
  readonly entity: string;
  /** The document. */
  readonly id: string;
  /** The version the step was asked for at: a document that changed since needs a new approval. */
  readonly version: number;
  /** The company it is of. */
  readonly companyId: Tenancy.CompanyId;
  /** What it is worth. */
  readonly amount: Money.Money;
}

/** The port that says whether a step is approved. */
export class ApprovalGate extends Context.Service<
  ApprovalGate,
  {
    /**
     * Whether the step may go ahead. It is asked outside the command's unit of
     * work, so an answer of `"pending"` may store the request for approval.
     */
    readonly check: (
      request: Request,
    ) => Effect.Effect<
      "approved" | "pending",
      BizError.Unavailable | BizError.Forbidden | BizError.BusinessRuleViolation,
      Tenancy.TenantContext | Actor.CurrentActor
    >;
  }
>()("@effect-biz/sales/ApprovalGate/ApprovalGate") {}

/**
 * Nothing needs approval beyond the caller's own permission.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
 *
 * const isProvided = Effect.map(Effect.serviceOption(ApprovalGate.ApprovalGate), Option.isSome);
 * console.log(Effect.runSync(isProvided.pipe(Effect.provide(ApprovalGate.layerOpen)))); // true
 * ```
 */
export const layerOpen: Layer.Layer<ApprovalGate> = Layer.succeed(
  ApprovalGate,
  ApprovalGate.of({ check: () => Effect.succeed("approved") }),
);
