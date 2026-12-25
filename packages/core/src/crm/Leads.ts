/**
 * The lead service: capturing leads, working them, and converting them to
 * parties.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` whether
 * the `CurrentPrincipal` may (one of {@link actions}), then loads, decides
 * and commits in one unit of work, recording its event (`./LeadEvent`) in the
 * same batch. A command on a stored lead takes the version the caller loaded
 * as its last argument; when the lead has moved on since, it is
 * `ConcurrencyConflict`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Actor from "../Actor.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as Page from "../Page.js";
import * as Tenancy from "../Tenancy.js";
import type * as Duplicate from "../party/Duplicate.js";
import * as Party from "../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { authorizing, validated } from "../internal/service.js";
import * as Lead from "./Lead.js";

/** The verbs of {@link actions}. */
export type Verb =
  | "create"
  | "capture"
  | "read"
  | "list"
  | "update"
  | "assign"
  | "set-status"
  | "convert";

/**
 * The actions this service authorises, for the host's `AuthorizationModel`.
 * All but two are on the lead (`Lead::"<id>"`, a new one's for
 * `lead:create`): `lead:list` and `lead:capture` are on `Lead::"*"`. Grant a
 * web form `lead:capture` and nothing else: it tells its caller nothing.
 */
export const actions: Authorization.Catalogue<"lead", Verb> = Authorization.catalogue({
  resource: "lead",
  entityType: Lead.ENTITY,
  verbs: ["create", "capture", "read", "list", "update", "assign", "set-status", "convert"],
});

/** What every call runs under: the tenant, the actor its audit fields name, and the principal it is authorised as. */
export type CallContext =
  | Tenancy.TenantContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** What entering a lead runs under: the company it is for too. */
export type CaptureContext = CallContext | Tenancy.CompanyContext;

/** What a read fails with. */
export type ReadError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound;

/** What a command on a stored lead fails with. */
export type CommandError = ReadError | BizError.ConcurrencyConflict | BizError.InvalidTransition;

/** What entering a lead fails with. */
export type CaptureError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.ConcurrencyConflict;

/** What a lead may already be. */
export interface Duplicates {
  /** Parties it may be: organisations, then people, the likeliest of each first. */
  readonly parties: ReadonlyArray<Duplicate.Candidate>;
  /** Other leads with its email address or phone number, whatever their status. */
  readonly leads: ReadonlyArray<Lead.Lead>;
}

/** The likelihood from which `convert`, left to choose, takes a stored party for the lead's own. */
export const LIKELY = 0.75;

/** The lead service's shape. */
export interface Service {
  /** Enters a lead for the current company, as staff do. A person already known is not looked for: see {@link Service.findDuplicates}. */
  readonly create: (
    input: Lead.CreateInput,
  ) => Effect.Effect<Lead.Lead, CaptureError, CaptureContext>;
  /**
   * Takes what somebody typed into the host's web form. When they are an open
   * lead of the company already, by email address or else by phone number,
   * the enquiry is added to it and fills the gaps in what it knows. Nothing
   * is returned, so a visitor cannot learn who is known. Limiting how often
   * it is called and keeping spam out are the host's.
   */
  readonly capture: (input: Lead.CaptureInput) => Effect.Effect<void, CaptureError, CaptureContext>;
  /** The lead with this id, archived or not. */
  readonly get: (id: Lead.LeadId) => Effect.Effect<Lead.Lead, ReadError, CallContext>;
  /** One page of the tenant's leads that match. */
  readonly find: (
    query: Lead.LeadQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Lead.Lead>, ReadError, CallContext>;
  /** The parties and the other leads that may be this one. It asks for `lead:list` and `party:list` too. */
  readonly findDuplicates: (id: Lead.LeadId) => Effect.Effect<Duplicates, ReadError, CallContext>;
  /**
   * Changes the fields given. A converted lead changes no more: its party
   * does. One left with nothing to know it by is `crm.lead-unidentified`.
   */
  readonly update: (
    id: Lead.LeadId,
    input: Lead.UpdateInput,
    version?: number,
  ) => Effect.Effect<Lead.Lead, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /** Scores the lead again, for when the rules have changed. */
  readonly rescore: (
    id: Lead.LeadId,
  ) => Effect.Effect<Lead.Lead, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /** Gives the lead to a staff account to follow up. */
  readonly assign: (
    id: Lead.LeadId,
    owner: Party.Account,
    version?: number,
  ) => Effect.Effect<Lead.Lead, CommandError, CallContext>;
  /** Takes the lead from whoever has it. */
  readonly unassign: (
    id: Lead.LeadId,
    version?: number,
  ) => Effect.Effect<Lead.Lead, CommandError, CallContext>;
  /** Sets an open status; one `Lead.isOpenTo` refuses is `InvalidTransition`. `"new"` takes up again a lead that was given up. */
  readonly setStatus: (
    id: Lead.LeadId,
    status: Lead.OpenStatus,
    version?: number,
  ) => Effect.Effect<Lead.Lead, CommandError, CallContext>;
  /** Gives up an open lead. */
  readonly disqualify: (
    id: Lead.LeadId,
    reason: Lead.DisqualifiedReason,
    version?: number,
  ) => Effect.Effect<Lead.Lead, CommandError, CallContext>;
  /**
   * Makes an open lead a customer: an organisation, a person, or both with
   * the person as the organisation's contact. A side the input does not name
   * is the likeliest stored party when it scores at least {@link LIKELY}, and
   * otherwise a new one: an organisation (or a person alone) with the role
   * `"prospect"`, a contact with `"contact"`. A stored party is changed in
   * nothing but that relationship. All of it commits at once, or none.
   *
   * The marketing the lead agreed to becomes the consent of the person (or
   * of the organisation, when there is none), dated when they agreed: a
   * stored party that has withdrawn since stays withdrawn.
   *
   * A lead with no name to give a new party is `crm.lead-needs-name`, and a
   * party given for the wrong side `crm.not-an-organisation` or
   * `crm.not-a-person`. It asks the party service, so for its actions too:
   * `party:list`, and `party:create`, `party:read` or `party:update`.
   */
  readonly convert: (
    id: Lead.LeadId,
    input?: Lead.ConvertInput,
    version?: number,
  ) => Effect.Effect<Lead.Lead, CommandError | BizError.BusinessRuleViolation, CallContext>;
}

/**
 * The lead service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Leads extends Context.Service<Leads, Service>()("@effect-biz/crm/Leads/Leads") {}

/**
 * What a provider writes of the service. It is called only by those who may, with input
 * that was checked, and asks the party service as the caller.
 */
export type Implementation = Service;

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
      create: Effect.fn("Leads.create")(function* (raw) {
        const input = yield* validated(Lead.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      capture: Effect.fn("Leads.capture")(function* (raw) {
        const input = yield* validated(Lead.CaptureInput, raw);
        yield* authorize("capture", "*");
        return yield* provider.capture(input);
      }),
      get: Effect.fn("Leads.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Leads.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      findDuplicates: Effect.fn("Leads.findDuplicates")(function* (id) {
        yield* authorize("read", id);
        yield* authorize("list", "*");
        return yield* provider.findDuplicates(id);
      }),
      update: Effect.fn("Leads.update")(function* (id, raw, version) {
        const input = yield* validated(Lead.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      rescore: Effect.fn("Leads.rescore")(function* (id) {
        yield* authorize("update", id);
        return yield* provider.rescore(id);
      }),
      assign: Effect.fn("Leads.assign")(function* (id, raw, version) {
        const owner = yield* validated(Party.Account, raw);
        yield* authorize("assign", id);
        return yield* provider.assign(id, owner, version);
      }),
      unassign: Effect.fn("Leads.unassign")(function* (id, version) {
        yield* authorize("assign", id);
        return yield* provider.unassign(id, version);
      }),
      setStatus: Effect.fn("Leads.setStatus")(function* (id, raw, version) {
        const status = yield* validated(Lead.OpenStatus, raw);
        yield* authorize("set-status", id);
        return yield* provider.setStatus(id, status, version);
      }),
      disqualify: Effect.fn("Leads.disqualify")(function* (id, raw, version) {
        const reason = yield* validated(Lead.DisqualifiedReason, raw);
        yield* authorize("set-status", id);
        return yield* provider.disqualify(id, reason, version);
      }),
      convert: Effect.fn("Leads.convert")(function* (id, raw = {}, version) {
        const input = yield* validated(Lead.ConvertInput, raw);
        yield* authorize("convert", id);
        return yield* provider.convert(id, input, version);
      }),
    };
  });
