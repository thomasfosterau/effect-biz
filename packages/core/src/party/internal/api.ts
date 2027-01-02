/**
 * Each call of a service as the caller, which the HTTP and RPC handlers share.
 *
 * @internal
 */

import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Effect from "effect/Effect";
import * as Parties from "../Parties.js";
import * as Profiles from "../Profiles.js";
import type * as Requests from "./requests.js";

/** Runs a call of the party service as the caller. */
export const withParties = <A, E extends BizError.BizError, R>(
  call: (parties: Parties.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Parties.Parties.use(call));

/** Runs a call of the profile service as the caller. */
export const withProfiles = <A, E extends BizError.BizError, R>(
  call: (profiles: Profiles.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Profiles.Profiles.use(call));

/** Runs a list of parties. */
export const findParties = ({ query, page, holding: held }: Requests.SearchParties) =>
  withParties((parties) => parties.find({ ...query, ...held }, page));
