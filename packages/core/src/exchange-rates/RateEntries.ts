/**
 * The rate entry service, which a provider implements: enters a tenant's
 * exchange rates by hand, imports them from the host's `./RateSource`, and
 * says which one counts.
 *
 * A provider also answers core's `ExchangeRates` port from what it keeps, so
 * that pricing and the ledger convert at the rates entered here.
 *
 * See {@link RateEntries} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as ExchangeRate from "../ExchangeRate.js";
import type { CallContext, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as RateEntry from "./RateEntry.js";
import * as RateSource from "./RateSource.js";

const verbs = ["read", "list", "enter", "import"] as const;

/** What a caller may do with rate entries. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `RateEntry::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"rate-entry", Verb> = Authorization.catalogue({
  resource: "rate-entry",
  entityType: RateEntry.ENTITY,
  verbs,
});

/** What entering a rate fails with. */
export type EnterError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.ConcurrencyConflict;

/** What reads the entries, which a provider answers as they are. */
interface Reads extends Pick<Crud<RateEntry.RateEntry, RateEntry.RateEntryId>, "get" | "find"> {
  /**
   * The rate that something of a day is converted at: the last entered for
   * the latest day by then, in either direction (`core.no-exchange-rate`).
   */
  readonly rate: (
    input: RateEntry.RateInput,
  ) => Effect.Effect<
    ExchangeRate.ExchangeRate,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/** The rate entry service's methods. */
export interface Service extends Reads {
  /** Enters a rate. It counts from now on, in place of any there is for its currencies and day. */
  readonly enter: (
    input: RateEntry.EnterInput,
  ) => Effect.Effect<RateEntry.RateEntry, EnterError, CallContext>;
  /**
   * Imports the rates that the host's `RateSource` published for a day.
   * Importing a day again enters only what the source has changed since.
   */
  readonly import: (
    input: RateEntry.ImportInput,
  ) => Effect.Effect<RateEntry.Imported, EnterError | BizError.Unsupported, CallContext>;
}

/**
 * The {@link RateEntries} service.
 *
 * @example
 * ```ts
 * import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
 *
 * console.log(RateEntries.actions.action("import")); // "rate-entry:import"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class RateEntries extends Context.Service<RateEntries, Service>()(
  "@effect-biz/exchange-rates/RateEntries/RateEntries",
) {}

/** What a provider writes of {@link RateEntries}. */
export type Implementation = Provider.Methods<
  Reads & {
    /** Keeps a rate as the last for its currencies and day. */
    readonly enter: (
      rate: ExchangeRate.ExchangeRate,
    ) => Effect.Effect<RateEntry.RateEntry, EnterError, CallContext>;
    /** Keeps those of some published rates that are {@link RateEntry.unsaid}, all of them or none. */
    readonly record: (
      published: ReadonlyArray<ExchangeRate.ExchangeRate>,
    ) => Effect.Effect<RateEntry.Imported, EnterError, CallContext>;
  }
>;

/** The service over a provider's implementation: it checks the input and the caller, and asks the source. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer | RateSource.RateSource> =>
  Effect.gen(function* () {
    const authorize = authorizing(yield* Auth.Authorizer.Authorizer, actions);
    const source = yield* RateSource.RateSource;

    return {
      enter: Effect.fn("RateEntries.enter")(function* (raw) {
        const input = yield* validated(RateEntry.EnterInput, raw);
        yield* authorize("enter", "*");
        return yield* provider.enter(
          new ExchangeRate.ExchangeRate({ ...input, source: input.source ?? RateEntry.byHand }),
        );
      }),
      import: Effect.fn("RateEntries.import")(function* (raw) {
        const { on } = yield* validated(RateEntry.ImportInput, raw);
        yield* authorize("import", "*");
        // Asked before the unit of work opens, as the source may be slow.
        return yield* provider.record(yield* source.published(on));
      }),
      rate: Effect.fn("RateEntries.rate")(function* (raw) {
        const input = yield* validated(RateEntry.RateInput, raw);
        yield* authorize("read", "*");
        return yield* provider.rate(input);
      }),
      get: Effect.fn("RateEntries.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("RateEntries.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
