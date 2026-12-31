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
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as EventRecorder from "../EventRecorder.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import type * as Page from "../Page.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import type * as Duplicate from "../party/Duplicate.js";
import * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Consent from "./Consent.js";
import * as Writes from "./internal/consentWrites.js";
import * as Commands from "./internal/leads.js";
import { authorizing, validated } from "./internal/service.js";
import * as Lead from "./Lead.js";
import * as LeadEvent from "./LeadEvent.js";
import * as LeadRepository from "./LeadRepository.js";
import * as LeadScoring from "./LeadScoring.js";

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
    query: LeadRepository.LeadQuery,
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

/** Who a lead is and how to reach them, as its input gives them. */
const contactOf = ({ person, organisationName, email, phone }: Lead.CaptureInput) => ({
  person: Option.map(
    Option.fromUndefinedOr(person),
    ({ givenName, familyName }) =>
      new Lead.Name({ givenName, familyName: Option.fromUndefinedOr(familyName) }),
  ),
  organisationName: Option.fromUndefinedOr(organisationName),
  email: Option.fromUndefinedOr(email),
  phone: Option.fromUndefinedOr(phone),
});

/** What somebody gave, as an enquiry at this moment. */
const enquiryOf = (input: Lead.CaptureInput) =>
  Effect.map(
    DateTime.now,
    (at) =>
      new Lead.Enquiry({
        ...contactOf(input),
        at,
        source: input.source,
        message: Option.fromUndefinedOr(input.message),
        marketing: Option.fromUndefinedOr(input.marketing),
      }),
  );

/** How to reach a lead, as ways of reaching a party. */
const mechanismsOf = ({ email, phone }: Lead.Lead): ReadonlyArray<Party.ContactMechanismInput> => [
  ...Array.map(Option.toArray(email), (value) => ({ kind: "email" as const, value })),
  ...Array.map(Option.toArray(phone), (value) => ({ kind: "phone" as const, value })),
];

/** The organisation a lead names, as a party to create. The person's address is theirs, when there is one. */
const organisationOf = (lead: Lead.Lead): Option.Option<Party.CreateInput> =>
  Option.map(lead.organisationName, (legalName) => ({
    details: new Party.Organisation({ legalName, tradingNames: [] }),
    roles: ["prospect"],
    contactMechanisms: Option.isSome(lead.person) ? [] : mechanismsOf(lead),
  }));

/** The person a lead is, as a party to create. */
const personOf = (lead: Lead.Lead): Option.Option<Party.CreateInput> =>
  Option.map(lead.person, ({ givenName, familyName }) => ({
    details: new Party.Person({ givenName, familyName, preferredName: Option.none() }),
    roles: [Option.isSome(lead.organisationName) ? "contact" : "prospect"],
    contactMechanisms: mechanismsOf(lead),
  }));

/** A stored party's id, or a party to create. */
type Side = Party.PartyId | Party.CreateInput;

/** The other party's side of a violation. */
const wrongKind = {
  Organisation: { code: "crm.not-an-organisation", reason: "That party is a person" },
  Person: { code: "crm.not-a-person", reason: "That party is an organisation" },
} as const;

const dependencies = Effect.all(
  {
    leads: Effect.service(LeadRepository.LeadRepository),
    parties: Effect.service(Parties.Parties),
    scoring: Effect.service(LeadScoring.LeadScoring),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    consents: Writes.writes,
    ids: Effect.service(Id.IdGenerator),
    registry: Effect.service(Extension.ExtensionRegistry),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const serviceOf = ({
  leads,
  parties,
  scoring,
  unitOfWork,
  recorder,
  consents,
  ids,
  registry,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** Runs a lead's own command; the caller has authorised it and opens the transaction. */
  const execute = (id: Lead.LeadId, command: Commands.Command, version?: number) =>
    leads
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  /** One command that no business rule refuses, authorised and in its own transaction. */
  const change = (verb: Verb, id: Lead.LeadId, command: Commands.Command, version?: number) =>
    Effect.andThen(authorize(verb, id), transact(execute(id, command, version))).pipe(
      Effect.catchTag("BusinessRuleViolation", Effect.die),
    );

  /** Stages a new lead and its event; the caller opens the transaction. */
  const store = Effect.fnUntraced(function* (
    id: Lead.LeadId,
    input: Lead.CaptureInput,
    extensions: Extension.Extensions,
    owner: Option.Option<Party.Account>,
  ) {
    const companyId = yield* Tenancy.currentCompany;
    const enquiry = yield* enquiryOf(input);
    const facts = {
      ...contactOf(input),
      source: input.source,
      enquiries: [enquiry],
      extensions,
    };
    const lead = new Lead.Lead({
      ...facts,
      id,
      companyId,
      owner,
      status: "new",
      disqualifiedReason: Option.none(),
      score: yield* scoring.score(facts),
      lastEnquiryAt: enquiry.at,
      conversion: Option.none(),
      audit: yield* Audit.created,
    });
    yield* leads.insert(lead).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    yield* recorder.record(
      LeadEvent.Captured.of({
        aggregate: { kind: Lead.ENTITY, id, version: lead.audit.version },
        payload: {
          leadId: id,
          companyId,
          source: lead.source,
          score: lead.score,
          owner,
          extensions: registry.publishable(Lead.ENTITY, extensions),
        },
      }),
    );

    return lead;
  });

  /** The open lead of the current company that a form's sender already is: by email address, else by phone number when either has no address. */
  const knownAs = Effect.fnUntraced(function* ({ email, phone }: Lead.CaptureInput) {
    const companyId = yield* Tenancy.currentCompany;
    const first = (query: LeadRepository.LeadQuery) =>
      Effect.map(leads.find({ ...query, isOpen: true, eq: { companyId } }), ({ items }) => items);
    const byEmail = email === undefined ? [] : yield* first({ email });
    if (Array.isReadonlyArrayNonEmpty(byEmail)) return Array.head(byEmail);
    const byPhone = phone === undefined ? [] : yield* first({ phone });

    return Array.findFirst(byPhone, (lead) => email === undefined || Option.isNone(lead.email));
  });

  /** Adds an enquiry to an open lead; the caller opens the transaction. */
  const enquire = Effect.fnUntraced(function* (
    lead: Lead.Lead,
    input: Lead.CaptureInput,
    extensions: Extension.Extensions,
  ) {
    const enquiry = yield* enquiryOf(input);
    const enquiries = Commands.kept([...lead.enquiries, enquiry]);
    const fields = Commands.enquired(lead, {
      ...contactOf(input),
      source: input.source,
      extensions,
    });
    const score = yield* scoring.score({ ...fields, enquiries });
    yield* execute(
      lead.id,
      new Commands.Enquire({ fields, enquiries, at: enquiry.at, source: input.source, score }),
      lead.audit.version,
    );
  });

  /** Sets a lead's own fields and the score they give it. */
  const revise = Effect.fnUntraced(function* (
    id: Lead.LeadId,
    input: Lead.UpdateInput,
    version?: number,
  ) {
    yield* authorize("update", id);
    const extensions = yield* registry.validate(Lead.ENTITY, input.extensions ?? {});
    return yield* transact(
      Effect.gen(function* () {
        const lead = yield* leads.get(id);
        const fields = Commands.updated(lead, { ...input, extensions });
        const command = new Commands.Update({
          fields,
          score: yield* scoring.score({ ...fields, enquiries: lead.enquiries }),
          publishable: registry.publishable(Lead.ENTITY, extensions),
        });
        return yield* execute(id, command, version ?? lead.audit.version);
      }),
    );
  });

  /** The stored parties that may be one of a lead's sides, compared by all the lead gives. */
  const candidates = (lead: Lead.Lead, { details }: Party.CreateInput) =>
    parties.findDuplicates({ details, contactMechanisms: mechanismsOf(lead) });

  /** The party a caller chose for a side, or its survivor, which is of that kind. */
  const chosen = (partyId: Party.PartyId, kind: Party.Kind) =>
    Effect.flatMap(
      parties.get(partyId),
      ({ id, details }): Effect.Effect<Side, BizError.BusinessRuleViolation> =>
        details._tag === kind
          ? Effect.succeed(id)
          : Effect.fail(new BizError.BusinessRuleViolation(wrongKind[kind])),
    );

  /** One side of a conversion: the party asked for, the likely one, or a new one; none when the lead has no such side. */
  const sideOf = Effect.fnUntraced(function* (
    lead: Lead.Lead,
    kind: Party.Kind,
    target?: Party.PartyId | "new",
  ) {
    if (target !== undefined && target !== "new") return Option.some(yield* chosen(target, kind));
    const draft = kind === "Organisation" ? organisationOf(lead) : personOf(lead);
    if (Option.isNone(draft)) {
      return target === "new"
        ? yield* new BizError.BusinessRuleViolation({
            code: "crm.lead-needs-name",
            reason: "A new party needs the lead's name for it",
          })
        : Option.none<Side>();
    }
    const found = target === "new" ? [] : yield* candidates(lead, draft.value);

    const likely = Array.findFirst(
      found,
      ({ party, score }) =>
        score >= LIKELY && !Audit.isArchived(party) && Option.isNone(party.mergedInto),
    );
    return Option.some<Side>(
      Option.match(likely, { onNone: () => draft.value, onSome: ({ party }) => party.id }),
    );
  });

  /** The parties of a conversion in its transaction: both sides, or the one there is. */
  const settle = Effect.fnUntraced(function* (
    organisation: Option.Option<Side>,
    person: Option.Option<Side>,
  ) {
    if (Option.isSome(organisation) && Option.isSome(person)) {
      const made = yield* parties.addContact({
        organisation: organisation.value,
        person: person.value,
      });
      return { partyId: made.organisation.id, contactId: Option.some(made.person.id) };
    }
    const only = yield* Effect.fromOption(
      Option.orElse(organisation, () => person),
      () =>
        new BizError.BusinessRuleViolation({
          code: "crm.lead-needs-name",
          reason: "A lead with no name converts only to a party that is stored already",
        }),
    );
    const partyId = Predicate.isString(only) ? only : (yield* parties.create(only)).id;

    return { partyId, contactId: Option.none<Party.PartyId>() };
  });

  /** Records what a lead agreed to as the consent of who it became, as of when they did; the caller opens the transaction. */
  const recordConsent = Effect.fnUntraced(function* (lead: Lead.Lead, partyId: Party.PartyId) {
    yield* Effect.forEach(
      Consent.Channel.literals,
      (channel) => {
        const changes = Array.flatMap(lead.enquiries, ({ marketing, at }) =>
          Array.map(
            Option.toArray(Option.filter(marketing, ({ channels }) => channels.includes(channel))),
            ({ source, wordingVersion }): Writes.Given => ({
              status: "granted",
              basis: Option.some("express"),
              source,
              wordingVersion: Option.some(wordingVersion),
              at,
            }),
          ),
        );
        return Array.isReadonlyArrayNonEmpty(changes)
          ? consents.record(partyId, channel, changes)
          : Effect.void;
      },
      { concurrency: 1, discard: true },
    );
  });

  return {
    create: Effect.fn("Leads.create")(function* (raw) {
      const input = yield* validated(Lead.CreateInput, raw);
      const id = yield* Effect.provideService(Id.generate(Lead.LeadId), Id.IdGenerator, ids);
      yield* authorize("create", id);
      const extensions = yield* registry.validate(Lead.ENTITY, input.extensions ?? {});
      return yield* transact(store(id, input, extensions, Option.fromUndefinedOr(input.owner)));
    }),
    capture: Effect.fn("Leads.capture")(function* (raw) {
      const input = yield* validated(Lead.CaptureInput, raw);
      const id = yield* Effect.provideService(Id.generate(Lead.LeadId), Id.IdGenerator, ids);
      yield* authorize("capture", "*");
      const extensions = yield* registry.validate(Lead.ENTITY, input.extensions ?? {});
      yield* transact(
        Effect.gen(function* () {
          const known = yield* knownAs(input);
          if (Option.isSome(known)) yield* enquire(known.value, input, extensions);
          else yield* store(id, input, extensions, Option.none());
        }),
      ).pipe(
        Effect.catchTags({
          // The lead was read open in this transaction, at the version the command is given.
          NotFound: Effect.die,
          InvalidTransition: Effect.die,
          BusinessRuleViolation: Effect.die,
        }),
      );
    }),
    get: Effect.fn("Leads.get")(function* (id) {
      yield* authorize("read", id);
      return yield* leads.get(id);
    }),
    find: Effect.fn("Leads.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(Lead.ENTITY, query.extensions);
      return yield* leads.find(query, request);
    }),
    findDuplicates: Effect.fn("Leads.findDuplicates")(function* (id) {
      yield* authorize("read", id);
      yield* authorize("list", "*");
      const lead = yield* leads.get(id);
      const drafts = Array.getSomes([organisationOf(lead), personOf(lead)]);
      const found = yield* Effect.forEach(drafts, (draft) => candidates(lead, draft), {
        concurrency: 1,
      });
      const queries: ReadonlyArray<LeadRepository.LeadQuery> = [
        ...Array.map(Option.toArray(lead.email), (email) => ({ email })),
        ...Array.map(Option.toArray(lead.phone), (phone) => ({ phone })),
      ];
      const others = yield* Effect.forEach(
        queries,
        (query) => Effect.map(leads.find(query), ({ items }) => items),
        { concurrency: 1 },
      );

      return {
        parties: Array.flatten(found),
        leads: Array.filter(
          Array.dedupeWith(Array.flatten(others), (left, right) => left.id === right.id),
          (each) => each.id !== id,
        ),
      };
    }),
    update: Effect.fn("Leads.update")(function* (id, raw, version) {
      return yield* revise(id, yield* validated(Lead.UpdateInput, raw), version);
    }),
    rescore: Effect.fn("Leads.rescore")(function* (id) {
      return yield* revise(id, {});
    }),
    assign: Effect.fn("Leads.assign")(function* (id, raw, version) {
      const owner = yield* validated(Party.Account, raw);
      return yield* change(
        "assign",
        id,
        new Commands.Assign({ owner: Option.some(owner) }),
        version,
      );
    }),
    unassign: Effect.fn("Leads.unassign")(function* (id, version) {
      return yield* change("assign", id, new Commands.Assign({ owner: Option.none() }), version);
    }),
    setStatus: Effect.fn("Leads.setStatus")(function* (id, raw, version) {
      const status = yield* validated(Lead.OpenStatus, raw);
      return yield* change("set-status", id, new Commands.SetStatus({ status }), version);
    }),
    disqualify: Effect.fn("Leads.disqualify")(function* (id, raw, version) {
      const reason = yield* validated(Lead.DisqualifiedReason, raw);
      return yield* change("set-status", id, new Commands.Disqualify({ reason }), version);
    }),
    convert: Effect.fn("Leads.convert")(function* (id, raw = {}, version) {
      const input = yield* validated(Lead.ConvertInput, raw);
      yield* authorize("convert", id);
      const lead = yield* leads.get(id);
      if (!Lead.isOpen(lead)) {
        return yield* new BizError.InvalidTransition({
          entity: Lead.ENTITY,
          id,
          from: lead.status,
          command: "convert",
        });
      }
      const organisation = yield* sideOf(lead, "Organisation", input.organisation);
      const person = yield* sideOf(lead, "Person", input.contact);
      return yield* transact(
        Effect.gen(function* () {
          const settled = yield* settle(organisation, person);
          const { partyId, contactId } = settled;
          const createdIds = Array.filter(
            [partyId, ...Option.toArray(contactId)],
            (each) => !Array.some([organisation, person], Option.contains<Side>(each)),
          );
          const conversion = new Lead.Conversion({ partyId, contactId, at: yield* DateTime.now });
          yield* recordConsent(
            lead,
            Option.getOrElse(contactId, () => partyId),
          );
          // At the version its sides were chosen from.
          return yield* execute(
            id,
            new Commands.Convert({ conversion, createdIds }),
            version ?? lead.audit.version,
          );
        }),
        // Neither side carries an identifier, the one thing a party may not share.
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    }),
  };
};

/**
 * The {@link Leads} service.
 *
 * It needs the lead and consent repositories, the party service, core's unit of work and
 * event recorder, a `LeadScoring` (`LeadScoring.layerNone` for none), the
 * host's extensions (`Extension.layerEmpty` for none) and effect-auth's
 * `Authorizer`.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
 * import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
 * import * as LeadRepository from "@thomasfosterau/effect-biz/crm/LeadRepository";
 * import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
 * import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
 *
 * const program = Effect.gen(function* () {
 *   const leads = yield* Leads.Leads;
 *   const { id } = yield* leads.create({
 *     person: { givenName: "Sam", familyName: "Lee" },
 *     organisationName: "Acme Pty Ltd",
 *     source: "event",
 *   });
 *   yield* leads.setStatus(id, "qualified");
 *   const { status, conversion } = yield* leads.convert(id);
 *   return [status, Option.isSome(conversion)];
 * });
 *
 * const layer = Leads.layer.pipe(
 *   Layer.provide([LeadRepository.layerMemory, LeadScoring.layerNone, Parties.layer]),
 *   Layer.provide([
 *     ConsentRepository.layerMemory,
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Localisation.layerDefault,
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // ["converted", true]
 * ```
 */
export const layer: Layer.Layer<Leads, never, Effect.Services<typeof dependencies>> = Layer.effect(
  Leads,
  Effect.map(dependencies, serviceOf),
);
