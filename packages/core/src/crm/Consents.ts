/**
 * The consent service: recording who has agreed to marketing on which
 * channel, stopping it when they ask, and saying who may be sent it.
 *
 * No record means no consent. Each command validates its input, asks
 * effect-auth's `Authorizer` (one of {@link actions}, on the party), and
 * commits its change and its event (`./ConsentEvent`) in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Consent from "./Consent.js";
import { authorizing, validated } from "../internal/service.js";

/** The verbs of {@link actions}. */
export type Verb = "read" | "list" | "grant" | "import" | "unsubscribe";

/**
 * The actions this service authorises, for the host's `AuthorizationModel`.
 * All are on the party (`Party::"<id>"`), so that a policy may let a person
 * change their own, but `consent:list`, which is on `Party::"*"`.
 */
export const actions: Authorization.Catalogue<"consent", Verb> = Authorization.catalogue({
  resource: "consent",
  entityType: Party.ENTITY,
  verbs: ["read", "list", "grant", "import", "unsubscribe"],
});

/** The consent service's shape. A party merged into another is its survivor throughout. */
export interface Service {
  /** The party's consent on each channel there is a record of. */
  readonly forParty: (
    partyId: Party.PartyId,
  ) => Effect.Effect<
    ReadonlyArray<Consent.Consent>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /**
   * Those of the parties who may be sent marketing on the channel now, in the
   * order given: what to ask just before sending. The ids are compared as
   * they are given.
   */
  readonly granted: (
    partyIds: ReadonlyArray<Party.PartyId>,
    channel: Consent.Channel,
  ) => Effect.Effect<
    ReadonlyArray<Party.PartyId>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext
  >;
  /**
   * Records that the party agreed. The same again changes nothing, nor does
   * inferred consent where there is express. Once they have withdrawn,
   * only express consent is taken (`crm.consent-withdrawn`).
   */
  readonly grant: (
    partyId: Party.PartyId,
    input: Consent.GrantInput,
  ) => Effect.Effect<
    Consent.Consent,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Records changes made before, such as those the last system kept, with
   * the times given: none in the future. The party's consent is then what all
   * of its changes come to, in the order they were made, so an old grant
   * leaves a later withdrawal standing. One already recorded is not added
   * again, so an import may be run again.
   */
  readonly importChanges: (
    partyId: Party.PartyId,
    input: Consent.ImportInput,
  ) => Effect.Effect<Consent.Consent, Parties.CommandError, Parties.CallContext>;
  /**
   * Records that the party wants no more marketing, on the channels given or
   * on all of them, whether or not they had agreed to it.
   */
  readonly unsubscribe: (
    partyId: Party.PartyId,
    input: Consent.UnsubscribeInput,
  ) => Effect.Effect<ReadonlyArray<Consent.Consent>, Parties.CommandError, Parties.CallContext>;
}

/**
 * The consent service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Consents extends Context.Service<Consents, Service>()(
  "@effect-biz/crm/Consents/Consents",
) {}

/**
 * What a provider writes of the service: its methods, called only by those who may, with input that was checked.
 */
export type Implementation = Provider.Methods<Service>;

/**
 * The service over a provider, which validates each input and asks the
 * `Authorizer` before it calls it.
 */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      forParty: Effect.fn("Consents.forParty")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.forParty(id);
      }),
      granted: Effect.fn("Consents.granted")(function* (partyIds, channel) {
        yield* authorize("list", "*");
        return yield* provider.granted(partyIds, channel);
      }),
      grant: Effect.fn("Consents.grant")(function* (id, raw) {
        const input = yield* validated(Consent.GrantInput, raw);
        yield* authorize("grant", id);
        return yield* provider.grant(id, input);
      }),
      importChanges: Effect.fn("Consents.importChanges")(function* (id, raw) {
        const input = yield* validated(Consent.ImportInput, raw);
        yield* authorize("import", id);
        const now = yield* DateTime.now;
        const future = Array.findFirstIndex(input.changes, ({ at }) =>
          DateTime.isGreaterThan(at, now),
        );
        if (Option.isSome(future)) {
          return yield* BizError.invalid(
            ["changes", future.value, "at"],
            "Expected a time that has passed",
          );
        }
        return yield* provider.importChanges(id, input);
      }),
      unsubscribe: Effect.fn("Consents.unsubscribe")(function* (id, raw) {
        const input = yield* validated(Consent.UnsubscribeInput, raw);
        yield* authorize("unsubscribe", id);
        return yield* provider.unsubscribe(id, input);
      }),
    };
  });
