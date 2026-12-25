/** What `Leads` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import { CrmStores } from "./stores.js";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Consent from "@thomasfosterau/effect-biz/crm/Consent";
import * as Writes from "./consentWrites.js";
import {
  Converting,
  LeadCommands as Commands,
} from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as LeadEvent from "@thomasfosterau/effect-biz/crm/LeadEvent";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";

/** A stored party's id, or a party to create. */
type Side = Party.PartyId | Party.CreateInput;

/** The other party's side of a violation. */
const wrongKind = {
  Organisation: { code: "crm.not-an-organisation", reason: "That party is a person" },
  Person: { code: "crm.not-a-person", reason: "That party is an organisation" },
} as const;

const dependencies = Effect.all(
  {
    leads: CrmStores.from("leads"),
    parties: Effect.service(Parties.Parties),
    scoring: Effect.service(LeadScoring.LeadScoring),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    consents: Writes.writes,
    ids: Effect.service(Id.IdGenerator),
    registry: Effect.service(Extension.ExtensionRegistry),
  },
  { concurrency: 1 },
);

const providerOf = ({
  leads,
  parties,
  scoring,
  unitOfWork,
  recorder,
  consents,
  ids,
  registry,
}: Effect.Success<typeof dependencies>): Leads.Implementation => {
  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** Runs a lead's own command; the caller opens the transaction. */
  const execute = (id: Lead.LeadId, command: Commands.Command, version?: number) =>
    leads
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  /** One command that no business rule refuses, in its own transaction. */
  const change = (id: Lead.LeadId, command: Commands.Command, version?: number) =>
    transact(execute(id, command, version)).pipe(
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
    const enquiry = Converting.enquiryOf(input, yield* DateTime.now);
    const facts = {
      ...Converting.contactOf(input),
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
    const first = (query: Lead.LeadQuery) =>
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
    const enquiry = Converting.enquiryOf(input, yield* DateTime.now);
    const enquiries = Commands.kept([...lead.enquiries, enquiry]);
    const fields = Commands.enquired(lead, {
      ...Converting.contactOf(input),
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
    parties.findDuplicates({ details, contactMechanisms: Converting.mechanismsOf(lead) });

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
    const draft =
      kind === "Organisation" ? Converting.organisationOf(lead) : Converting.personOf(lead);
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
        score >= Leads.LIKELY && !Audit.isArchived(party) && Option.isNone(party.mergedInto),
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
  const recordConsent = (lead: Lead.Lead, partyId: Party.PartyId) =>
    Effect.forEach(
      Consent.Channel.literals,
      (channel) => {
        const changes = Converting.agreedTo(lead, channel);
        return Array.isReadonlyArrayNonEmpty(changes)
          ? consents.record(partyId, channel, changes)
          : Effect.void;
      },
      { concurrency: 1, discard: true },
    );

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* Effect.provideService(Id.generate(Lead.LeadId), Id.IdGenerator, ids);
      const extensions = yield* registry.validate(Lead.ENTITY, input.extensions ?? {});
      return yield* transact(store(id, input, extensions, Option.fromUndefinedOr(input.owner)));
    }),
    capture: Effect.fnUntraced(function* (input) {
      const id = yield* Effect.provideService(Id.generate(Lead.LeadId), Id.IdGenerator, ids);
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
    get: Effect.fnUntraced(function* (id) {
      return yield* leads.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Lead.ENTITY, query.extensions);
      return yield* leads.find(query, request);
    }),
    findDuplicates: Effect.fnUntraced(function* (id) {
      const lead = yield* leads.get(id);
      const drafts = Array.getSomes([Converting.organisationOf(lead), Converting.personOf(lead)]);
      const found = yield* Effect.forEach(drafts, (draft) => candidates(lead, draft), {
        concurrency: 1,
      });
      const queries: ReadonlyArray<Lead.LeadQuery> = [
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
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* revise(id, input, version);
    }),
    rescore: Effect.fnUntraced(function* (id) {
      return yield* revise(id, {});
    }),
    assign: Effect.fnUntraced(function* (id, owner, version) {
      return yield* change(id, new Commands.Assign({ owner: Option.some(owner) }), version);
    }),
    unassign: Effect.fnUntraced(function* (id, version) {
      return yield* change(id, new Commands.Assign({ owner: Option.none() }), version);
    }),
    setStatus: Effect.fnUntraced(function* (id, status, version) {
      return yield* change(id, new Commands.SetStatus({ status }), version);
    }),
    disqualify: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(id, new Commands.Disqualify({ reason }), version);
    }),
    convert: Effect.fnUntraced(function* (id, input = {}, version) {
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

/** The provider of `Leads`. */
export const leads = Effect.map(dependencies, providerOf);
