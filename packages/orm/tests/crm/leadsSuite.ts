/** What the lead service does, whatever stores the leads. */
import { eventsOf } from "../../../core/tests/trail.fixtures.ts";
import { expect } from "vite-plus/test";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as TestClock from "effect/testing/TestClock";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as LeadEvent from "@thomasfosterau/effect-biz/crm/LeadEvent";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as LeadSubscriber from "../../src/crm/LeadSubscriber.ts";
import {
  as,
  asForm,
  Campaign,
  company,
  emailOf,
  handleAll,
  Hobby,
  organisation,
  otherCompany,
  otherTenant,
  person,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";
import { CrmStores } from "../../src/crm/internal/stores.ts";
import { isLeadOf } from "./matching.ts";

const events = Effect.map(takeEvents(eventsOf(LeadEvent)), (found) =>
  Array.map(found, ({ type }) => type.replace("crm.lead.", "")),
);

/** What a visitor types into the form. */
const enquiry: Lead.CaptureInput = {
  person: { givenName: "Sam", familyName: "Lee" },
  organisationName: "Acme Holdings Pty Ltd",
  email: "sam@acme.example",
  source: "web-form",
  message: "How much is it?",
};

/** The only open lead there is. */
const onlyLead = Effect.fn("onlyLead")(function* () {
  const leads = yield* Leads.Leads;
  const { items } = yield* leads.find({ isOpen: true });
  const [lead] = yield* Schema.decodeUnknownEffect(Schema.toType(Schema.Tuple([Lead.Lead])))(items);

  return lead;
});

/** The parties a lead converted to. */
const conversionOf = ({ conversion }: Lead.Lead) => Effect.fromOption(conversion);

const allParties = Effect.fn("allParties")(function* () {
  const parties = yield* Parties.Parties;

  return (yield* parties.find({})).items;
});

/** A lead at version 1, as one of the variants a query tells apart. */
const newLead = Effect.fnUntraced(function* (variant: Partial<Lead.Lead> = {}) {
  const audit = yield* Audit.created;

  return new Lead.Lead({
    id: yield* Id.generate(Lead.LeadId),
    companyId: company,
    person: Option.some(new Lead.Name({ givenName: "Sam", familyName: Option.none() })),
    organisationName: Option.none(),
    email: Option.none(),
    phone: Option.none(),
    source: "web-form",
    owner: Option.none(),
    status: "new",
    disqualifiedReason: Option.none(),
    score: 0,
    enquiries: [],
    lastEnquiryAt: audit.createdAt,
    conversion: Option.none(),
    extensions: {},
    audit,
    ...variant,
  });
});

const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");
const sam = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d2");

const variants: ReadonlyArray<Partial<Lead.Lead>> = [
  { email: Option.some("Sam@Example.com"), score: 40 },
  { phone: Option.some("+61 2 5550 1234"), status: "contacted" },
  { owner: Option.some({ type: "User", id: "ana" }), organisationName: Option.some("100% Fun") },
  { owner: Option.some({ type: "Bot", id: "ana" }), status: "disqualified" },
  {
    status: "converted",
    conversion: Option.some(
      new Lead.Conversion({
        partyId: acme,
        contactId: Option.some(sam),
        at: DateTime.makeUnsafe(0),
      }),
    ),
  },
];

/** Each query, by what it exercises, and how many of the variants meet it. */
const queries: ReadonlyArray<readonly [string, Lead.LeadQuery, number]> = [
  ["an email address, in any case", { email: " sam@example.COM" }, 1],
  ["a phone number, however written", { phone: "(02) 5550 1234" }, 1],
  ["an owner, by type and id", { owner: { type: "User", id: "ana" } }, 1],
  ["a customer", { party: acme }, 1],
  ["a contact", { party: sam }, 1],
  ["open", { isOpen: true }, 3],
  ["finished", { isOpen: false }, 2],
  ["an organisation's name", { search: "fun" }, 1],
  ["a wildcard taken literally", { search: "0% f" }, 1],
  ["a wildcard that is no wildcard", { search: "s_m" }, 0],
  ["core's conditions too", { isOpen: true, range: { score: { gte: 1 } } }, 1],
];

export const leadsSuite = <E>(storage: Storage<E>): void => {
  suite("The lead repository", storage, (test) => {
    Array.forEach(
      Testing.repositoryContract({
        repository: CrmStores.from("leads"),
        make: newLead(),
        change: (lead) => new Lead.Lead({ ...Struct.omit(lead, ["score"]), score: 99 }),
      }),
      (contractCase) => test(contractCase.name, () => contractCase.run),
    );

    test("finds what isLeadOf does, a page at a time", () =>
      Effect.gen(function* () {
        const leads = yield* CrmStores.from("leads");
        const seed = Effect.forEach(
          variants,
          (variant) => Effect.tap(newLead(variant), (lead) => leads.insert(lead)),
          { concurrency: 1 },
        );
        yield* as("ana", otherTenant)(seed);
        const stored = yield* seed;
        expect(yield* leads.getMany(Array.map(stored, ({ id }) => id))).toEqual(stored);
        yield* Effect.forEach(
          queries,
          ([label, query, count]) =>
            Effect.gen(function* () {
              const first = yield* leads.find(query, { limit: 1 });
              const rest = yield* Option.match(first.nextCursor, {
                onNone: () => Effect.succeed([]),
                onSome: (cursor) => Effect.map(leads.find(query, { cursor }), ({ items }) => items),
              });
              const found = [...first.items, ...rest];
              expect(found, label).toHaveLength(count);
              expect(
                Array.every(found, (lead) => isLeadOf(lead, query)),
                label,
              ).toBe(true);
            }),
          { concurrency: 1, discard: true },
        );
      }).pipe(as("ana")));
  });

  suite("Capturing leads", storage, (test) => {
    test("adds a repeated enquiry to the lead, filling its gaps, and answers both alike", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const capture = (input: Lead.CaptureInput) => leads.capture(input).pipe(asForm);
        const first = yield* capture(enquiry);
        yield* TestClock.adjust("1 day");
        const second = yield* capture({
          email: "SAM@acme.example",
          person: { givenName: "Samuel" },
          phone: "0400 000 000",
          source: "event",
          message: "Any news?",
        });
        expect([first, second]).toEqual([undefined, undefined]);
        const lead = yield* onlyLead();
        expect(lead).toMatchObject({
          person: Option.some({ givenName: "Sam" }),
          phone: Option.some("0400 000 000"),
          source: "web-form",
          status: "new",
          score: 75,
        });
        // What was given the second time is kept, though the lead goes by the first.
        expect(lead.enquiries).toMatchObject([
          { message: Option.some("How much is it?"), source: "web-form" },
          { person: Option.some({ givenName: "Samuel" }), source: "event" },
        ]);
        expect(lead.lastEnquiryAt).toEqual(lead.enquiries[1]?.at);
        expect(yield* events).toEqual(["captured", "enquired"]);
      }).pipe(as("ana")));

    test("knows somebody by phone only when an address does not tell them apart", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const phone = "02 5550 1234";
        const count = Effect.map(leads.find({}), ({ items }) => items.length);
        yield* leads.capture({ phone, source: "web-form" });
        yield* leads.capture({
          phone: "+61 2 5550 1234",
          email: "a@b.example",
          source: "web-form",
        });
        expect(yield* count).toBe(1);
        // A colleague at the same number.
        yield* leads.capture({ phone, email: "c@b.example", source: "web-form" });
        expect(yield* count).toBe(2);
      }).pipe(as("ana")));

    test("starts a new lead for another company, or once the last one is finished", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        yield* leads.capture(enquiry);
        yield* leads.capture(enquiry).pipe(as("ana", undefined, otherCompany));
        const { items } = yield* leads.find({});
        expect(items.map(({ companyId }) => companyId)).toEqual([company, otherCompany]);
        yield* Effect.forEach(items, ({ id }) => leads.disqualify(id, "no-budget"), {
          concurrency: 1,
        });
        yield* leads.capture(enquiry);
        expect((yield* onlyLead()).enquiries).toHaveLength(1);
      }).pipe(as("ana")));

    test("keeps the latest enquiries only", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        yield* Effect.forEach(
          Array.range(0, Lead.MAX_ENQUIRIES),
          (index) => leads.capture({ ...enquiry, message: `Enquiry ${index}` }),
          { concurrency: 1, discard: true },
        );
        const { enquiries } = yield* onlyLead();
        expect(enquiries).toHaveLength(Lead.MAX_ENQUIRIES);
        expect(enquiries[0]?.message).toEqual(Option.some("Enquiry 1"));
      }).pipe(as("ana")));

    test("refuses a form with nobody in it, at its path, and an address that is not one", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const refused = (input: Lead.CaptureInput) => Effect.flip(leads.capture(input));
        expect(yield* refused({ source: "web-form", message: "Hi" })).toMatchObject({
          _tag: "ValidationError",
        });
        const invalid = yield* refused({ source: "web-form", email: "not an address" });
        expect(invalid).toMatchObject({ issues: [{ path: ["email"] }] });
        expect(invalid.message).not.toContain("not an address");
        expect(yield* events).toEqual([]);
      }).pipe(as("ana")));

    test("lets the form capture and do nothing else", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        yield* leads.capture(enquiry).pipe(asForm);
        const { id } = yield* onlyLead();
        const denied = yield* Effect.forEach(
          [
            Effect.asVoid(leads.create(enquiry)),
            Effect.asVoid(leads.get(id)),
            Effect.asVoid(leads.find({})),
            Effect.asVoid(leads.findDuplicates(id)),
            Effect.asVoid(leads.update(id, {})),
            Effect.asVoid(leads.rescore(id)),
            Effect.asVoid(leads.assign(id, { type: "User", id: "ana" })),
            Effect.asVoid(leads.unassign(id)),
            Effect.asVoid(leads.setStatus(id, "contacted")),
            Effect.asVoid(leads.disqualify(id, "spam")),
            Effect.asVoid(leads.convert(id)),
          ],
          (call) => Effect.map(Effect.flip(call), ({ _tag }) => _tag),
          { concurrency: 1 },
        ).pipe(asForm);
        expect(denied).toEqual(Array.map(denied, () => "Forbidden"));
        expect(denied).toHaveLength(Record.keys({ ...leads }).length - 1);
        expect((yield* leads.get(id)).audit.version).toBe(1);
      }).pipe(as("ana")));
  });

  suite("Working leads", storage, (test) => {
    test("moves a lead on, gives it up and takes it up again", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const { id } = yield* leads.create({ ...enquiry, owner: { type: "User", id: "lee" } });
        yield* leads.setStatus(id, "contacted");
        yield* leads.setStatus(id, "contacted");
        yield* leads.setStatus(id, "qualified");
        yield* leads.unassign(id);
        const lost = yield* leads.disqualify(id, "no-budget");
        expect(lost.disqualifiedReason).toEqual(Option.some("no-budget"));
        expect(yield* Effect.flip(leads.convert(id))).toMatchObject({
          _tag: "InvalidTransition",
          from: "disqualified",
        });
        expect(yield* Effect.flip(leads.setStatus(id, "qualified"))).toMatchObject({
          _tag: "InvalidTransition",
        });
        const again = yield* leads.setStatus(id, "new");
        expect(again.disqualifiedReason).toEqual(Option.none());
        expect(yield* events).toEqual([
          "captured",
          "status-changed",
          "status-changed",
          "assigned",
          "disqualified",
          "status-changed",
        ]);
        expect(yield* Effect.flip(leads.assign(id, { type: "User", id: "ana" }, 1))).toMatchObject({
          _tag: "ConcurrencyConflict",
        });
      }).pipe(as("ana")));

    test("scores a lead by the rules as its fields change", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const { id, score } = yield* leads.create({ phone: "0400 000 000", source: "web-form" });
        expect(score).toBe(0);
        const referred = yield* leads.update(id, {
          source: "referral",
          organisationName: Option.some("Acme"),
        });
        expect(referred.score).toBe(55);
        const { version } = referred.audit;
        expect((yield* leads.rescore(id)).audit.version).toBe(version);
        const bare = { phone: Option.none(), organisationName: Option.none() };
        expect(yield* Effect.flip(leads.update(id, bare))).toMatchObject({
          code: "crm.lead-unidentified",
        });
      }).pipe(as("ana")));

    test("puts nothing personal in an event", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const extensions = {
          ...(yield* Campaign.of("spring")),
          ...(yield* Hobby.of("falconry")),
        };
        const { id } = yield* leads.create({ ...enquiry, extensions });
        yield* leads.capture({ ...enquiry, message: "Hello?" });
        yield* leads.update(id, { phone: Option.some("0400 000 000"), extensions });
        yield* leads.convert(id);
        const recorded = yield* takeEvents(eventsOf(LeadEvent));
        expect(recorded).toHaveLength(4);
        const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(recorded);
        expect(text).toContain("spring");
        expect(text).not.toMatch(/Sam|Lee|Acme|acme\.example|0400|Hello|falconry/);
      }).pipe(as("ana")));
  });

  suite("Converting leads", storage, (test) => {
    test("carries over the marketing a form agreed to, dated when it was sent", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const consents = yield* Consents.Consents;
        yield* TestClock.adjust("1 day");
        const sent = yield* DateTime.now;
        const marketing = {
          channels: ["email", "sms"],
          wordingVersion: "2026-01",
          source: "web-form",
        } as const;
        yield* leads.capture({ ...enquiry, marketing });
        yield* TestClock.adjust("1 day");
        yield* leads.capture({ ...enquiry, message: "Any news?" });
        const lead = yield* Effect.fromOption(Array.head((yield* leads.find({})).items));
        yield* TestClock.adjust("1 day");
        const { partyId, contactId } = yield* conversionOf(yield* leads.convert(lead.id));
        const agreed = yield* consents.forParty(yield* Effect.fromOption(contactId));
        expect(agreed).toMatchObject(
          Array.map(marketing.channels, (channel) => ({
            channel,
            status: "granted",
            changes: [
              { at: sent, source: "web-form", wordingVersion: Option.some("2026-01"), by: "ana" },
            ],
          })),
        );
        expect(yield* consents.forParty(partyId)).toEqual([]);
      }).pipe(as("ana")));

    test("leaves a stored party that has unsubscribed since the form was sent so", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const parties = yield* Parties.Parties;
        const consents = yield* Consents.Consents;
        const { id } = yield* parties.create({ details: person("Sam", "Lee") });
        const lead = yield* leads.create({
          person: { givenName: "Sam", familyName: "Lee" },
          source: "event",
          marketing: { channels: ["email"], wordingVersion: "2026-01", source: "event" },
        });
        yield* TestClock.adjust("1 day");
        yield* consents.unsubscribe(id, { source: "phone-call", channels: ["email"] });
        yield* leads.convert(lead.id, { contact: id });
        const [email] = yield* consents.forParty(id);
        expect(email?.status).toBe("withdrawn");
        expect(Array.map(email?.changes ?? [], ({ source }) => source)).toEqual([
          "event",
          "phone-call",
        ]);
      }).pipe(as("ana")));

    test("keeps the enquiry that agreed to marketing, however many follow it", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const marketing = {
          channels: ["email"],
          wordingVersion: "2026-01",
          source: "web-form",
        } as const;
        yield* leads.capture({ ...enquiry, message: "First", marketing });
        yield* Effect.forEach(
          Array.range(1, Lead.MAX_ENQUIRIES),
          (each) => leads.capture({ ...enquiry, message: `Again ${each}` }),
          { concurrency: 1 },
        );
        const lead = yield* Effect.fromOption(Array.head((yield* leads.find({})).items));
        expect(lead.enquiries).toHaveLength(Lead.MAX_ENQUIRIES);
        expect(Array.map(Array.take(lead.enquiries, 2), ({ message }) => message)).toEqual([
          Option.some("First"),
          Option.some("Again 2"),
        ]);
      }).pipe(as("ana")));

    test("creates the organisation and its contact when neither is known", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const parties = yield* Parties.Parties;
        const { id } = yield* leads.create(enquiry);
        const converted = yield* leads.convert(id);
        const { partyId, contactId } = yield* conversionOf(converted);
        const customer = yield* parties.get(partyId);
        const contact = yield* parties.get(yield* Effect.fromOption(contactId));
        expect(customer).toMatchObject({
          details: { legalName: "Acme Holdings Pty Ltd" },
          roles: ["prospect"],
          contactMechanisms: [],
        });
        expect(contact).toMatchObject({
          displayName: "Sam Lee",
          roles: ["contact"],
          contactMechanisms: [{ value: "sam@acme.example" }],
          relationships: [{ kind: "contact-of", partyId }],
        });
        const [, event] = yield* takeEvents(eventsOf(LeadEvent));
        expect(event).toMatchObject({
          type: "crm.lead.converted",
          payload: { leadId: id, partyId, createdIds: [partyId, contact.id] },
        });
        expect(yield* Effect.flip(leads.convert(id))).toMatchObject({
          _tag: "InvalidTransition",
          from: "converted",
        });
        expect(yield* Effect.flip(leads.update(id, { source: "event" }))).toMatchObject({
          _tag: "InvalidTransition",
        });
        expect(yield* allParties()).toHaveLength(2);
      }).pipe(as("ana")));

    test("links the organisation and the person already stored when they are likely enough", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const parties = yield* Parties.Parties;
        const stored = yield* parties.addContact({
          organisation: {
            details: organisation("ACME Holdings"),
            contactMechanisms: [emailOf("accounts@acme.example")],
          },
          person: {
            details: person("Sam", "Lee"),
            contactMechanisms: [emailOf("sam@acme.example")],
          },
          title: "Buyer",
        });
        const { id } = yield* leads.create(enquiry);
        const found = yield* leads.findDuplicates(id);
        expect(found.parties.map(({ party }) => party.id)).toEqual([
          stored.organisation.id,
          stored.person.id,
        ]);
        expect(yield* conversionOf(yield* leads.convert(id))).toMatchObject({
          partyId: stored.organisation.id,
          contactId: Option.some(stored.person.id),
        });
        expect(yield* allParties()).toEqual([stored.person, stored.organisation]);
        const [, event] = yield* takeEvents(eventsOf(LeadEvent));
        expect(event).toMatchObject({ payload: { createdIds: [] } });
      }).pipe(as("ana")));

    test("passes over a namesake and an archived party", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const parties = yield* Parties.Parties;
        yield* parties.create({ details: person("Sam", "Lee") });
        const old = yield* parties.create({
          details: person("Sam", "Lee"),
          contactMechanisms: [emailOf("sam@acme.example")],
        });
        yield* parties.archive(old.id);
        const { id } = yield* leads.create({
          person: { givenName: "Sam", familyName: "Lee" },
          email: "sam@acme.example",
          source: "event",
        });
        const { partyId, contactId } = yield* conversionOf(yield* leads.convert(id));
        expect(contactId).toEqual(Option.none());
        expect(partyId).not.toBe(old.id);
        expect((yield* parties.get(partyId)).roles).toEqual(["prospect"]);
        expect(yield* allParties()).toHaveLength(2);
      }).pipe(as("ana")));

    test("does as it is told: a new party, or one chosen, by its survivor", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const parties = yield* Parties.Parties;
        const known = yield* parties.create({
          details: organisation("Acme Holdings"),
          contactMechanisms: [emailOf("hello@acme.example")],
        });
        const merged = yield* parties.create({ details: organisation("Zenith") });
        yield* parties.merge(known.id, [merged.id]);
        const convert = (input: Lead.ConvertInput) =>
          Effect.gen(function* () {
            const { id } = yield* leads.create(enquiry);
            return yield* conversionOf(yield* leads.convert(id, input));
          });
        expect((yield* convert({ organisation: "new" })).partyId).not.toBe(known.id);
        expect((yield* convert({ organisation: merged.id })).partyId).toBe(known.id);
        // A lead with only an address converts to parties that are stored already.
        const { id } = yield* leads.create({ email: "x@acme.example", source: "event" });
        const codeOf = (input: Lead.ConvertInput) =>
          leads.convert(id, input).pipe(
            Effect.as("none"),
            Effect.catchTag("BusinessRuleViolation", ({ code }) => Effect.succeed(code)),
          );
        expect(yield* codeOf({})).toBe("crm.lead-needs-name");
        expect(yield* codeOf({ contact: "new" })).toBe("crm.lead-needs-name");
        expect(yield* codeOf({ contact: known.id })).toBe("crm.not-a-person");
        expect(yield* codeOf({ organisation: known.id })).toBe("none");
      }).pipe(as("ana")));

    test("stores no party when the lead has moved on, or the caller may not make one", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const { id } = yield* leads.create(enquiry);
        yield* leads.setStatus(id, "contacted");
        expect(yield* Effect.flip(leads.convert(id, {}, 1))).toMatchObject({
          _tag: "ConcurrencyConflict",
        });
        expect(yield* Effect.flip(leads.convert(id).pipe(as("lee")))).toMatchObject({
          action: "party:list",
        });
        expect(yield* allParties()).toEqual([]);
        expect(yield* leads.get(id)).toMatchObject({ status: "contacted" });
      }).pipe(as("ana")));

    test("follows a customer and a contact merged into others", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const parties = yield* Parties.Parties;
        const { id } = yield* leads.create(enquiry);
        const { partyId, contactId } = yield* conversionOf(yield* leads.convert(id));
        const kept = yield* parties.create({ details: organisation("Acme Group") });
        const last = yield* parties.create({ details: person("Samuel", "Lee") });
        yield* parties.merge(kept.id, [partyId]);
        yield* parties.merge(last.id, [yield* Effect.fromOption(contactId)]);
        yield* handleAll(yield* LeadSubscriber.repointMerged);
        const moved = yield* leads.get(id);
        expect(yield* conversionOf(moved)).toMatchObject({
          partyId: kept.id,
          contactId: Option.some(last.id),
        });
        expect((yield* leads.find({ party: kept.id })).items).toEqual([moved]);
        expect((yield* events).filter((type) => type === "repointed")).toHaveLength(2);
      }).pipe(as("ana")));

    test("lists the other leads with the same address or number", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const first = yield* leads.create(enquiry);
        yield* leads.disqualify(first.id, "no-budget");
        const second = yield* leads.create({ ...enquiry, phone: "0400 000 000" });
        const third = yield* leads.create({ phone: "0400000000", source: "import" });
        yield* leads.create({ organisationName: "Zenith", source: "import" });
        const found = yield* leads.findDuplicates(second.id);
        expect(found.leads.map(({ id }) => id)).toEqual([first.id, third.id]);
      }).pipe(as("ana")));
  });
};
