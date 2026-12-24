/**
 * Parties: the organisations and people a business deals with, shared by
 * every effect-biz module. See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * ```ts
 * import { name } from "@thomasfosterau/effect-biz-party";
 *
 * console.log(name); // "@thomasfosterau/effect-biz-party"
 * ```
 */
export const name = "@thomasfosterau/effect-biz-party";

export * as Duplicate from "./Duplicate.js";
export * as Parties from "./Parties.js";
export * as Party from "./Party.js";
export * as PartyAccess from "./PartyAccess.js";
export * as PartyEvent from "./PartyEvent.js";
export * as PartyRepository from "./PartyRepository.js";
export * as PartySnapshot from "./PartySnapshot.js";
export * as Profile from "./Profile.js";
export * as ProfileEvent from "./ProfileEvent.js";
export * as ProfileRepository from "./ProfileRepository.js";
export * as Profiles from "./Profiles.js";
export * as Sql from "./Sql.js";
export * as TimelineSource from "./TimelineSource.js";
