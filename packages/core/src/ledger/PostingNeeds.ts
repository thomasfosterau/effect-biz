/**
 * What the host's modules post to accounts for, so that a company can be
 * asked for the accounts before a module has something to post.
 *
 * Each module that posts lists its needs, and the host puts them together.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type * as AccountMapping from "./AccountMapping.js";

/** The port that a host provides. */
export class PostingNeeds extends Context.Service<
  PostingNeeds,
  {
    /** What each of its modules needs. */
    readonly needs: ReadonlyArray<AccountMapping.Need>;
  }
>()("@effect-biz/ledger/PostingNeeds/PostingNeeds") {}

/**
 * The needs of a host's modules.
 *
 * @example
 * ```ts
 * import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 *
 * const needs = [
 *   {
 *     module: "shop",
 *     purpose: AccountMapping.Purpose.make("shop.takings"),
 *     kinds: ["income"],
 *     isOptional: false,
 *   },
 * ] as const;
 *
 * export const postingNeeds = PostingNeeds.layer(needs);
 *
 * console.log(needs[0].purpose); // "shop.takings"
 * ```
 */
export const layer = (needs: ReadonlyArray<AccountMapping.Need>): Layer.Layer<PostingNeeds> =>
  Layer.succeed(PostingNeeds, { needs });
