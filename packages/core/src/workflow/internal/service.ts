/** What the services of this module, and those who provide them, do alike. */
import * as BizError from "../../BizError.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import type * as Account from "../Account.js";

/** The account whose call it is. */
export const caller = Effect.map(
  Effect.service(Auth.Authorizer.CurrentPrincipal),
  ({ type, id }): Account.Account => ({ type, id }),
);

/** Refuses with a rule's code and reason. */
export const refuse = (code: string, reason: string) =>
  Effect.fail(new BizError.BusinessRuleViolation({ code, reason }));
