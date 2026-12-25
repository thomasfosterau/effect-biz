import { it } from "@effect/vitest";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import type * as Errors from "@thomasfosterau/effect-domain/Errors";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import * as Actor from "../../src/Actor.ts";
import * as Audit from "../../src/Audit.ts";
import type * as BizError from "../../src/BizError.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Company from "../../src/Company.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Address from "../../src/Address.ts";
import * as Money from "../../src/Money.ts";
import * as Percentage from "../../src/Percentage.ts";
import * as Activity from "../../src/crm/Activity.ts";
import * as Consent from "../../src/crm/Consent.ts";
import * as Forecast from "../../src/crm/Forecast.ts";
import * as Activities from "../../src/crm/internal/activities.ts";
import * as Consents from "../../src/crm/internal/consents.ts";
import * as Converting from "../../src/crm/internal/converting.ts";
import * as Leads from "../../src/crm/internal/leads.ts";
import * as Membership from "../../src/crm/internal/membership.ts";
import * as Opportunities from "../../src/crm/internal/opportunities.ts";
import * as Pipelines from "../../src/crm/internal/pipelines.ts";
import * as Segments from "../../src/crm/internal/segments.ts";
import * as Lead from "../../src/crm/Lead.ts";
import * as Opportunity from "../../src/crm/Opportunity.ts";
import * as Pipeline from "../../src/crm/Pipeline.ts";
import * as Segment from "../../src/crm/Segment.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Party from "../../src/party/Party.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { tenant } from "./Api.fixtures.ts";

const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");
const day = (days: number) => DateTime.add(at, { days });
const partyId = (last: number) => Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);
const [acme, sam, twin] = [partyId(1), partyId(2), partyId(3)];
const merge = { mergedIds: [sam, twin], survivorId: acme };
const ana: Party.Account = { type: "User", id: "ana" };

/** Runs commands on an entity in turn, and gives what it became and the events they recorded. */
const folding = <
  Name extends string,
  K extends string,
  S,
  Event extends Aggregate.Tagged,
  C extends Aggregate.Tagged,
  E,
  A,
>(
  aggregate: Aggregate.Aggregate<Name, K, S, Event, C, E>,
  id: K,
  start: S,
  read: (state: S) => A,
  commands: ReadonlyArray<C>,
) =>
  Effect.map(
    Effect.reduce(
      commands,
      () => ({ state: start, events: Array.empty<string>() }),
      (current, command) =>
        Effect.map(
          Aggregate.decide(aggregate, id, command, Option.some(current.state), {
            at,
            actor: Option.some("test"),
            tenant: Option.some<string>(tenant),
          }),
          (decision) =>
            Decision.isUnchanged(decision)
              ? current
              : {
                  state: decision.state,
                  events: Array.appendAll(
                    current.events,
                    Array.map(decision.events, ({ _tag }) => _tag.replace(/^crm\.\w+\./, "")),
                  ),
                },
        ),
    ),
    ({ state, events }) => ({ next: read(state), events }),
  );

/** What a refusal says: where it was and what was asked, or the rule. */
const refusalOf = (
  refusal:
    | BizError.BizError
    | Errors.AggregateAlreadyExists
    | Errors.AggregateNotFound
    | Errors.CrossTenantAccess
    | Errors.InstanceArchived,
) =>
  Match.value(refusal).pipe(
    Match.tag("InvalidTransition", ({ from, command }) => `${from}: ${command}`),
    Match.tag("BusinessRuleViolation", ({ code }) => code),
    Match.tag("ValidationError", ({ issues }) =>
      Array.map(issues, ({ path }) => path.join(".")).join(", "),
    ),
    Match.orElse(({ _tag }) => _tag),
  );

const asTest = Actor.withActor(Actor.system("test"));

const name = new Lead.Name({ givenName: "Sam", familyName: Option.some("Lee") });

/** A new lead that a person's name and address identify, with what a case needs of it. */
const leadWith = Effect.fnUntraced(function* (wanted: Partial<Lead.Lead>) {
  return new Lead.Lead({
    ...fieldsOf(yield* sampleOf(Lead.Lead)),
    person: Option.some(name),
    organisationName: Option.none(),
    email: Option.some("sam@example.com"),
    phone: Option.none(),
    status: "new",
    owner: Option.none(),
    disqualifiedReason: Option.none(),
    conversion: Option.none(),
    enquiries: [],
    extensions: {},
    ...wanted,
    audit: yield* Audit.created,
  });
});

const lead = Effect.fnUntraced(function* (
  wanted: Partial<Lead.Lead>,
  ...commands: ReadonlyArray<Leads.Command>
) {
  const start = yield* leadWith(wanted);
  return yield* folding(
    Leads.aggregate,
    start.id,
    Leads.entity.toInstance(start, tenant),
    (state) => Leads.entity.fromInstance(state, 2n),
    commands,
  );
});

const converted = (contactId: Option.Option<Party.PartyId>) =>
  new Lead.Conversion({ partyId: acme, contactId, at });

describe("a lead", () => {
  it.effect("goes from new to converted, and is taken up again once given up", () =>
    Effect.gen(function* () {
      const { next, events } = yield* lead(
        {},
        new Leads.SetStatus({ status: "contacted" }),
        new Leads.SetStatus({ status: "contacted" }),
        new Leads.Disqualify({ reason: "no-budget" }),
        new Leads.SetStatus({ status: "new" }),
        new Leads.Assign({ owner: Option.some(ana) }),
        new Leads.Assign({ owner: Option.some(ana) }),
        new Leads.Convert({ conversion: converted(Option.some(sam)), createdIds: [acme] }),
        new Leads.Repoint({ mergedIds: [sam], survivorId: twin }),
        new Leads.Repoint({ mergedIds: [sam], survivorId: twin }),
      );
      expect(events).toEqual([
        "status-changed",
        "disqualified",
        "status-changed",
        "assigned",
        "converted",
        "repointed",
      ]);
      expect(next.disqualifiedReason).toEqual(Option.none());
      expect(next.conversion).toEqual(Option.some(converted(Option.some(twin))));
      const unnamed = yield* lead({}, new Leads.Repoint(merge));
      expect(unnamed.events).toEqual([]);
    }).pipe(asTest),
  );

  it.effect("refuses what its status does not allow", () =>
    Effect.gen(function* () {
      const convert = new Leads.Convert({ conversion: converted(Option.none()), createdIds: [] });
      const { person, organisationName, email, phone, source, extensions, score } = yield* leadWith(
        {},
      );
      const fields = { person, organisationName, email, phone, source, extensions };
      const cases: ReadonlyArray<readonly [Lead.Status, Leads.Command]> = [
        ["converted", new Leads.SetStatus({ status: "new" })],
        ["converted", new Leads.Disqualify({ reason: "spam" })],
        ["disqualified", convert],
        ["converted", new Leads.Update({ fields, score, publishable: {} })],
        ["converted", new Leads.Enquire({ fields, enquiries: [], at, source, score })],
        [
          "new",
          new Leads.Update({
            fields: { ...fields, person: Option.none(), email: Option.none() },
            score,
            publishable: {},
          }),
        ],
      ];
      const refusals = yield* Effect.forEach(
        cases,
        ([status, command]) => Effect.map(Effect.flip(lead({ status }, command)), refusalOf),
        { concurrency: 1 },
      );
      expect(refusals).toEqual([
        "converted: setStatus",
        "converted: disqualify",
        "disqualified: convert",
        "converted: update",
        "converted: capture",
        "crm.lead-unidentified",
      ]);
    }).pipe(asTest),
  );

  it.effect("keeps what is known when somebody enquires again, and what an update leaves out", () =>
    Effect.gen(function* () {
      const known = yield* leadWith({ extensions: { a: 1, b: 2 } });
      const { person, email, phone, source } = known;
      const given = {
        person: Option.some(new Lead.Name({ givenName: "Other", familyName: Option.none() })),
        organisationName: Option.some("Acme"),
        email: Option.some("other@example.com"),
        phone: Option.some("02 5550 1234"),
        source: known.source,
        extensions: { a: 9, c: 3 },
      };
      const filled = Leads.enquired(known, given);
      expect(filled).toEqual({ ...given, person, email, extensions: { a: 1, b: 2, c: 3 } });
      const changed = Leads.updated(known, {
        organisationName: Option.some("Acme"),
        extensions: { c: 3 },
        removeExtensions: ["a"],
      });
      expect(changed).toEqual({
        person,
        organisationName: Option.some("Acme"),
        email,
        phone,
        source,
        extensions: { b: 2, c: 3 },
      });
      const { next, events } = yield* lead(
        {},
        new Leads.Enquire({ fields: filled, enquiries: [], at: day(1), source, score: 40 }),
        new Leads.Update({ fields: changed, score: 40, publishable: {} }),
        new Leads.Update({ fields: changed, score: 40, publishable: {} }),
      );
      expect(events).toEqual(["enquired", "updated"]);
      expect(next.lastEnquiryAt).toEqual(day(1));
      expect(Leads.searchText(next)).toBe("sam lee\nacme");
      expect(Leads.emailKey(" Sam@Example.COM")).toBe("sam@example.com");
    }).pipe(asTest),
  );

  it("keeps the last enquiry that agreed to marketing, however many came after", () => {
    const enquiry = (days: number, channels: ReadonlyArray<Consent.Channel> = []) =>
      Converting.enquiryOf(
        {
          email: "sam@example.com",
          source: "web-form",
          ...(Array.isReadonlyArrayNonEmpty(channels) && {
            marketing: { channels, source: "form", wordingVersion: "2" },
          }),
        },
        day(days),
      );
    const agreed = enquiry(0, ["email"]);
    const later = Array.makeBy(Lead.MAX_ENQUIRIES + 5, (index) => enquiry(index + 1));
    const kept = Leads.kept([agreed, ...later]);
    expect(kept).toHaveLength(Lead.MAX_ENQUIRIES);
    expect(kept[0]).toBe(agreed);
    expect(kept.at(-1)).toBe(later.at(-1));
    expect(Leads.kept([agreed, enquiry(1, ["email", "sms"])])).toHaveLength(2);
  });

  it.effect("becomes an organisation, a person, or both, who agreed when they did", () =>
    Effect.gen(function* () {
      const both = yield* leadWith({
        organisationName: Option.some("Acme"),
        phone: Option.some("02 5550 1234"),
        enquiries: [
          Converting.enquiryOf(
            {
              email: "sam@example.com",
              source: "web-form",
              marketing: { channels: ["email"], source: "form", wordingVersion: "2" },
            },
            day(1),
          ),
        ],
      });
      const mechanisms = [
        { kind: "email", value: "sam@example.com" },
        { kind: "phone", value: "02 5550 1234" },
      ];
      expect(Converting.organisationOf(both)).toMatchObject(
        Option.some({ roles: ["prospect"], contactMechanisms: [] }),
      );
      expect(Converting.personOf(both)).toMatchObject(
        Option.some({ roles: ["contact"], contactMechanisms: mechanisms }),
      );
      const business = yield* leadWith({
        person: Option.none(),
        organisationName: Option.some("Acme"),
      });
      expect(Converting.organisationOf(business)).toMatchObject(
        Option.some({ contactMechanisms: [mechanisms[0]] }),
      );
      expect(Converting.personOf(business)).toEqual(Option.none());
      const person = yield* leadWith({});
      expect(Converting.organisationOf(person)).toEqual(Option.none());
      expect(Converting.personOf(person)).toMatchObject(Option.some({ roles: ["prospect"] }));
      expect(Converting.agreedTo(both, "email")).toMatchObject([
        { status: "granted", basis: Option.some("express"), at: day(1) },
      ]);
      expect(Converting.agreedTo(both, "sms")).toEqual([]);
    }).pipe(asTest),
  );
});

/** A change of a party's consent. */
const change = (days: number, basis?: Consent.Basis, wordingVersion = "1") =>
  new Consent.Change({
    status: basis === undefined ? "withdrawn" : "granted",
    basis: Option.fromUndefinedOr(basis),
    source: "form",
    wordingVersion: Option.some(wordingVersion),
    at: day(days),
    by: "test",
  });

const consent = Effect.fnUntraced(function* (
  given: Array.NonEmptyReadonlyArray<Consent.Change>,
  ...commands: ReadonlyArray<Consents.Apply | Consents.Record | Consents.Absorb>
) {
  const { state } = Consents.recorded(given);
  const start = new Consent.Consent({
    id: Consent.consentIdOf(acme, "email"),
    partyId: acme,
    channel: "email",
    ...state,
    audit: yield* Audit.created,
  });
  const { next, events } = yield* folding(
    Consents.aggregate,
    start.id,
    Consents.entity.toInstance(start, tenant),
    (instance) => Consents.entity.fromInstance(instance, 2n),
    commands,
  );

  return {
    is: [next.status, Option.getOrElse(next.basis, () => "none")],
    changes: Array.map(next.changes, ({ status, source }) => `${status} by ${source}`),
    events,
  };
});

const absorb = (...changes: Array.NonEmptyReadonlyArray<Consent.Change>) =>
  new Consents.Absorb({ ...Consents.recorded(changes).state, at: day(9), by: "test" });

describe("a consent", () => {
  const apply = (each: Consent.Change) => new Consents.Apply({ change: each });

  it.effect("takes a change that says something new", () =>
    Effect.gen(function* () {
      const same = yield* consent(
        [change(0, "express")],
        apply(change(1, "express")),
        apply(change(2, "inferred")),
      );
      expect(same.events).toEqual([]);
      const { is, events } = yield* consent(
        [change(0, "inferred")],
        apply(change(1, "express")),
        apply(change(2, "express", "2")),
        apply(change(3)),
        apply(change(4)),
        apply(change(5, "express")),
      );
      expect(is).toEqual(["granted", "express"]);
      expect(events).toEqual(["changed", "changed", "changed", "changed"]);
      const refusal = yield* Effect.flip(consent([change(0)], apply(change(1, "inferred"))));
      expect(refusalOf(refusal)).toBe("crm.consent-withdrawn");
    }).pipe(asTest),
  );

  it.effect("rests on its changes in the order they were made, whenever they are recorded", () =>
    Effect.gen(function* () {
      const record = (...changes: Array.NonEmptyReadonlyArray<Consent.Change>) =>
        new Consents.Record({ changes });
      const older = yield* consent(
        [change(5)],
        record(change(1, "express"), change(1, "express")),
        record(change(1, "express")),
      );
      expect(older.is).toEqual(["withdrawn", "none"]);
      expect(older.changes).toEqual(["granted by form", "withdrawn by form"]);
      expect(older.events).toEqual([]);
      const newer = yield* consent([change(5)], record(change(6, "express")));
      expect([newer.is, newer.events]).toEqual([["granted", "express"], ["changed"]]);
      const weaker = yield* consent([change(1, "express")], record(change(2, "inferred")));
      expect(weaker.is).toEqual(["granted", "express"]);
    }).pipe(asTest),
  );

  it.effect("is withdrawn when either of two merged parties withdrew, for good", () =>
    Effect.gen(function* () {
      const withdrawn = yield* consent(
        [change(3, "express")],
        absorb(change(1)),
        absorb(change(1)),
      );
      expect(withdrawn.is).toEqual(["withdrawn", "none"]);
      expect(withdrawn.changes).toEqual([
        "withdrawn by form",
        "granted by form",
        "withdrawn by party-merge",
      ]);
      expect(withdrawn.events).toEqual(["changed"]);
      const better = yield* consent([change(1, "inferred")], absorb(change(2, "express")));
      expect([better.is, better.events]).toEqual([["granted", "express"], ["changed"]]);
      const alike = yield* consent([change(1, "inferred")], absorb(change(2, "inferred")));
      expect([alike.is, alike.events]).toEqual([["granted", "inferred"], []]);
      const nothing = yield* consent([change(1, "express")], absorb(change(1, "express")));
      expect(nothing.changes).toHaveLength(1);
    }).pipe(asTest),
  );
});

const activity = Effect.fnUntraced(function* (
  wanted: Partial<Activity.Activity>,
  ...commands: ReadonlyArray<Activities.Command>
) {
  const start = new Activity.Activity({
    ...fieldsOf(yield* sampleOf(Activity.Activity)),
    type: "call",
    subject: "Ring back",
    body: Option.none(),
    status: "planned",
    occurredAt: Option.none(),
    dueAt: Option.some(day(1)),
    remindAt: Option.some(day(0)),
    partyIds: [acme],
    extensions: {},
    ...wanted,
    audit: yield* Audit.created,
  });
  return yield* folding(
    Activities.aggregate,
    start.id,
    Activities.entity.toInstance(start, tenant),
    (state) => Activities.entity.fromInstance(state, 2n),
    commands,
  );
});

describe("an activity", () => {
  const complete = new Activities.Complete({ occurredAt: day(2), body: Option.some("Rang") });
  const update = (input: Activity.UpdateInput) => new Activities.Update({ input });

  it.effect("is done, planned again and cancelled", () =>
    Effect.gen(function* () {
      const { next, events } = yield* activity(
        {},
        new Activities.Remind({ now: day(-1) }),
        new Activities.Remind({ now: day(0) }),
        new Activities.Remind({ now: day(0) }),
        complete,
        update({ occurredAt: day(3) }),
        new Activities.Reopen(),
        update({ subject: "Ring again", extensions: { a: 1 } }),
        update({ subject: "Ring again", removeExtensions: ["b"] }),
        new Activities.Cancel(),
        new Activities.Remind({ now: day(9) }),
      );
      expect(events).toEqual([
        "reminder-due",
        "completed",
        "updated",
        "reopened",
        "updated",
        "cancelled",
      ]);
      expect(next).toMatchObject({
        status: "cancelled",
        subject: "Ring again",
        body: Option.some("Rang"),
        occurredAt: Option.none(),
        at: day(1),
        extensions: { a: 1 },
      });
    }).pipe(asTest),
  );

  it.effect("refuses what its status has none of", () =>
    Effect.gen(function* () {
      const refusals = yield* Effect.forEach(
        [
          activity({}, new Activities.Reopen()),
          activity({ status: "done" }, complete),
          activity({ status: "cancelled" }, new Activities.Cancel()),
          activity({}, update({ occurredAt: day(1) })),
          activity({ status: "done" }, update({ dueAt: Option.some(day(1)) })),
          activity({ status: "done" }, update({ remindAt: Option.some(day(1)) })),
        ],
        (each) => Effect.map(Effect.flip(each), refusalOf),
        { concurrency: 1 },
      );
      expect(refusals).toEqual([
        "planned: reopen",
        "done: complete",
        "cancelled: cancel",
        "crm.activity-not-done",
        "crm.activity-not-planned",
        "crm.activity-not-planned",
      ]);
    }).pipe(asTest),
  );

  it.effect("names the survivor of a merge once", () =>
    Effect.gen(function* () {
      const reassociate = new Activities.Reassociate({ remove: [sam, twin], add: [acme] });
      const { next, events } = yield* activity(
        { partyIds: [twin, acme, sam] },
        reassociate,
        reassociate,
      );
      expect([next.partyIds, events]).toEqual([[acme], ["updated"]]);
    }).pipe(asTest),
  );
});

/** Two stages of a pipeline: the second asks for a value, and a last one that is retired. */
const stages = Effect.map(sampleOf(Schema.toType(Pipeline.Stage)), (sample) => {
  const stage = (last: number, wanted: Partial<Pipeline.Stage> = {}) =>
    new Pipeline.Stage({
      ...fieldsOf(sample),
      id: Pipeline.StageId.make(`0190a6e4-1c2d-7abc-8def-0000000000e${last}`),
      requiredFields: [],
      isRetired: false,
      ...wanted,
    });
  return {
    first: stage(1),
    second: stage(2, { requiredFields: ["closeOn"] }),
    retired: stage(3, { isRetired: true }),
  };
});

const opportunity = Effect.fnUntraced(function* (
  wanted: Partial<Opportunity.Opportunity>,
  ...commands: ReadonlyArray<Opportunities.Command>
) {
  const { first } = yield* stages;
  const start = new Opportunity.Opportunity({
    ...fieldsOf(yield* sampleOf(Opportunity.Opportunity)),
    partyId: sam,
    contactId: Option.some(twin),
    stageId: first.id,
    status: "open",
    closing: Option.none(),
    closeOn: Option.none(),
    lastActivityAt: at,
    history: [new Opportunity.StageEntry({ stageId: first.id, at, by: "test" })],
    extensions: {},
    ...wanted,
    audit: yield* Audit.created,
  });
  return yield* folding(
    Opportunities.aggregate,
    start.id,
    Opportunities.entity.toInstance(start, tenant),
    (state) => Opportunities.entity.fromInstance(state, 2n),
    commands,
  );
});

describe("an opportunity", () => {
  const closing = new Opportunity.Closing({
    reason: Option.none(),
    note: Option.none(),
    at,
  });
  const edit = (stage: Pipeline.Stage, input: Opportunity.UpdateInput = {}, days = 1) =>
    new Opportunities.Change({ input, stage, at: day(days), by: "test" });

  it.effect("moves through its stages, closes and is opened again", () =>
    Effect.gen(function* () {
      const { first, second } = yield* stages;
      const { next, events } = yield* opportunity(
        {},
        edit(first),
        edit(first, { name: "Forty chairs", extensions: { a: 1 } }),
        edit(second, { closeOn: Option.some(CalendarDate.CalendarDate.make("2026-04-01")) }),
        new Opportunities.Touch({ at }),
        new Opportunities.Touch({ at: day(3) }),
        new Opportunities.Close({ status: "lost", closing }),
        new Opportunities.Touch({ at: day(4) }),
        new Opportunities.Reopen({ at: day(5) }),
        new Opportunities.Close({ status: "won", closing }),
        new Opportunities.Repoint(merge),
        new Opportunities.Repoint(merge),
      );
      expect(events).toEqual([
        "updated",
        "updated",
        "stage-changed",
        "lost",
        "reopened",
        "won",
        "updated",
      ]);
      expect(next).toMatchObject({
        name: "Forty chairs",
        status: "won",
        stageId: second.id,
        partyId: acme,
        contactId: Option.some(acme),
        lastActivityAt: day(5),
      });
      expect(Array.map(next.history, ({ stageId }) => stageId)).toEqual([first.id, second.id]);
    }).pipe(asTest),
  );

  it.effect("refuses a stage it may not enter, and any change once closed", () =>
    Effect.gen(function* () {
      const { first, second, retired } = yield* stages;
      const refusals = yield* Effect.forEach(
        [
          opportunity({}, edit(second)),
          opportunity({}, edit(retired)),
          opportunity({ status: "won" }, edit(first)),
          opportunity({ status: "won" }, edit(second)),
          opportunity({ status: "won" }, new Opportunities.Close({ status: "won", closing })),
          opportunity({ status: "won" }, new Opportunities.Close({ status: "lost", closing })),
          opportunity({}, new Opportunities.Reopen({ at })),
        ],
        (each) => Effect.map(Effect.flip(each), refusalOf),
        { concurrency: 1 },
      );
      expect(refusals).toEqual([
        "closeOn",
        "crm.stage-retired",
        "won: update",
        "won: move",
        "won: win",
        "won: lose",
        "open: reopen",
      ]);
    }).pipe(asTest),
  );

  it.effect("has a pipeline that keeps every stage it had, one of them open", () =>
    Effect.gen(function* () {
      const { first, second, retired } = yield* stages;
      const start = new Pipeline.Pipeline({
        ...fieldsOf(yield* sampleOf(Pipeline.Pipeline)),
        name: "New business",
        stages: [first],
        audit: yield* Audit.created,
      });
      const pipeline = (...commands: ReadonlyArray<Pipelines.Update>) =>
        folding(
          Pipelines.aggregate,
          start.id,
          Pipelines.entity.toInstance(start, tenant),
          (state) => Pipelines.entity.fromInstance(state, 2n),
          commands,
        );
      const { next, events } = yield* pipeline(
        new Pipelines.Update({ name: "Renewals" }),
        new Pipelines.Update({}),
        new Pipelines.Update({ stages: [second, first] }),
      );
      expect([next.name, next.stages, events]).toEqual([
        "Renewals",
        [second, first],
        ["updated", "updated"],
      ]);
      const closed = new Pipeline.Stage({ ...fieldsOf(first), isRetired: true });
      const refusals = yield* Effect.forEach(
        [[second], [closed, retired]] as const,
        (each) =>
          Effect.map(Effect.flip(pipeline(new Pipelines.Update({ stages: each }))), refusalOf),
        { concurrency: 1 },
      );
      expect(refusals).toEqual(["crm.stage-removed", "stages"]);
    }).pipe(asTest),
  );
});

describe("a forecast", () => {
  const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));
  const usd = (amount: string) => Money.make(Decimal.make(amount), Currency.make("USD"));
  const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });
  const lineOf = ({ count, total, weighted }: Forecast.Line) => [
    count,
    `${BigDecimal.format(total.amount)} ${total.currency}`,
    BigDecimal.format(weighted.amount),
  ];

  const pipeline = Effect.map(stages, ({ first, second }) => ({
    stages: Array.make(
      new Pipeline.Stage({ ...fieldsOf(first), probability: percent("10") }),
      new Pipeline.Stage({ ...fieldsOf(second), probability: percent("50") }),
    ),
  }));

  it.effect("weighs what is open, by currency, stage and owner", () =>
    Effect.gen(function* () {
      const { first, second } = yield* stages;
      const bo: Party.Account = { type: "User", id: "bo" };
      const plain = { owner: Option.none(), probability: Option.none(), value: Option.none() };
      const each = yield* Effect.forEach(
        [
          { ...plain, value: Option.some(aud("100")), owner: Option.some(bo) },
          { ...plain, value: Option.some(aud("200")), owner: Option.some(ana), stageId: second.id },
          { ...plain, value: Option.some(usd("50")), probability: Option.some(percent("100")) },
          { ...plain, value: Option.some(aud("900")), status: "won" as const },
          plain,
        ],
        (wanted) => Effect.map(opportunity(wanted), ({ next }) => next),
        { concurrency: 1 },
      );
      const forecast = Forecast.forecastOf(yield* pipeline, each);
      expect(Array.map(forecast.totals, lineOf)).toEqual([
        [2, "300 AUD", "110"],
        [1, "50 USD", "50"],
      ]);
      expect(Array.map(forecast.stages, (line) => [line.stageId, ...lineOf(line)])).toEqual([
        [first.id, 1, "100 AUD", "10"],
        [first.id, 1, "50 USD", "50"],
        [second.id, 1, "200 AUD", "100"],
      ]);
      expect(Array.map(forecast.owners, ({ owner }) => owner)).toEqual([
        Option.none(),
        Option.some(ana),
        Option.some(bo),
      ]);
      expect(forecast.unvalued).toBe(1);
    }).pipe(asTest),
  );

  it.effect("measures how far each went, and how long it took", () =>
    Effect.gen(function* () {
      const { first, second } = yield* stages;
      const entry = (stage: Pipeline.Stage, days: number) =>
        new Opportunity.StageEntry({ stageId: stage.id, at: day(days), by: "test" });
      const closedAt = (days: number) =>
        Option.some(
          new Opportunity.Closing({ reason: Option.none(), note: Option.none(), at: day(days) }),
        );
      const each = yield* Effect.forEach(
        [
          {
            status: "won" as const,
            openedAt: at,
            stageId: second.id,
            history: [entry(first, 0), entry(second, 2)] as const,
            closing: closedAt(6),
            value: Option.some(aud("100")),
          },
          {
            status: "lost" as const,
            history: [entry(first, 0)] as const,
            closing: closedAt(4),
          },
          { stageId: second.id, history: [entry(second, 0)] as const },
        ],
        (wanted) => Effect.map(opportunity(wanted), ({ next }) => next),
        { concurrency: 1 },
      );
      const metrics = Forecast.metricsOf(yield* pipeline, each);
      const { opened, open, won, lost, wonValue, averageTimeToWin } = metrics;
      expect([opened, open, won, lost]).toEqual([3, 1, 1, 1]);
      expect([wonValue, averageTimeToWin]).toEqual([[aud("100")], Option.some(Duration.days(6))]);
      expect(metrics.stages).toEqual([
        {
          stageId: first.id,
          entered: 2,
          advanced: 1,
          lost: 1,
          averageTime: Option.some(Duration.days(3)),
        },
        {
          stageId: second.id,
          entered: 2,
          advanced: 1,
          lost: 0,
          averageTime: Option.some(Duration.days(4)),
        },
      ]);
      expect(Forecast.metricsOf(yield* pipeline, []).averageTimeToWin).toEqual(Option.none());
    }).pipe(asTest),
  );
});

const segment = Effect.fnUntraced(function* (
  definition: Segment.Definition,
  ...commands: ReadonlyArray<Segments.Command>
) {
  const start = new Segment.Segment({
    ...fieldsOf(yield* sampleOf(Segment.Segment)),
    name: "Trade",
    definition,
    audit: yield* Audit.created,
  });
  return yield* folding(
    Segments.aggregate,
    start.id,
    Segments.entity.toInstance(start, tenant),
    (state) => Segments.entity.fromInstance(state, 2n),
    commands,
  );
});

describe("a segment", () => {
  const criteria: Segment.Criteria = { tags: ["trade"] };
  const update = (input: Segment.UpdateInput) => new Segments.Update({ input });
  const held = new Segment.Static({ partyIds: [sam] });

  it.effect("changes its members or its criteria, whichever it has", () =>
    Effect.gen(function* () {
      const fixed = yield* segment(
        held,
        new Segments.ChangeMembers({ add: [twin], remove: [] }),
        new Segments.ChangeMembers({ add: [twin], remove: [acme] }),
        new Segments.Repoint(merge),
        new Segments.Repoint(merge),
        update({ name: "Wholesale" }),
        update({ name: "Wholesale" }),
      );
      expect(fixed.next.definition).toEqual(new Segment.Static({ partyIds: [acme] }));
      expect(fixed.events).toEqual(["members-changed", "members-changed", "updated"]);
      const dynamic = yield* segment(
        new Segment.Dynamic({ criteria: {} }),
        update({ criteria }),
        new Segments.Repoint(merge),
      );
      expect(dynamic.next.definition).toEqual(new Segment.Dynamic({ criteria }));
      expect(dynamic.events).toEqual(["updated"]);

      const many = Array.makeBy(Segment.maxMembers, (index) =>
        Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-${String(index).padStart(12, "0")}`),
      );
      const refusals = yield* Effect.forEach(
        [
          segment(held, update({ criteria })),
          segment(dynamic.next.definition, new Segments.ChangeMembers({ add: [sam], remove: [] })),
          segment(held, new Segments.ChangeMembers({ add: many, remove: [] })),
        ],
        (each) => Effect.map(Effect.flip(each), refusalOf),
        { concurrency: 1 },
      );
      expect(refusals).toEqual(["crm.segment-static", "crm.segment-dynamic", "crm.segment-full"]);
    }).pipe(asTest),
  );

  it.effect("holds a party that meets each of its criteria", () =>
    Effect.gen(function* () {
      const party = new Party.Party({
        ...fieldsOf(yield* sampleOf(Party.Party)),
        roles: ["customer"],
        tags: ["trade"],
        addresses: [],
      });
      const holds = (each: Segment.Criteria) => Membership.isWithin(each)(party);
      expect(holds({})).toBe(true);
      expect(holds({ roles: ["customer", "supplier"], tags: ["trade"] })).toBe(true);
      expect(holds({ roles: ["supplier"], tags: ["trade"] })).toBe(false);
      expect(holds({ tags: ["retail"] })).toBe(false);
      expect(holds({ locations: [{ country: Company.CountryCode.make("AU") }] })).toBe(false);

      const { address, ...rest } = fieldsOf(yield* sampleOf(Party.PartyAddress));
      const inVictoria = new Party.Party({
        ...fieldsOf(party),
        addresses: [
          new Party.PartyAddress({
            ...rest,
            address: new Address.Address({
              ...fieldsOf(address),
              country: Company.CountryCode.make("AU"),
              subdivision: Option.some("VIC"),
            }),
          }),
        ],
      });
      const isIn = (country: string, subdivision?: string) =>
        Membership.isWithin({
          locations: [
            {
              country: Company.CountryCode.make(country),
              ...(subdivision !== undefined && { subdivision }),
            },
          ],
        })(inVictoria);
      expect([isIn("AU"), isIn("AU", "VIC"), isIn("AU", "NSW"), isIn("NZ")]).toEqual([
        true,
        true,
        false,
        false,
      ]);

      const ordered = (window: Segment.LastOrdered, days: number) =>
        Membership.isOrderedWithin(window, at, day(-days));
      expect(ordered({ atLeastDaysAgo: 30 }, 30)).toBe(true);
      expect(ordered({ atLeastDaysAgo: 30 }, 29)).toBe(false);
      expect(ordered({ atMostDaysAgo: 30 }, 30)).toBe(true);
      expect(ordered({ atMostDaysAgo: 30 }, 31)).toBe(false);
    }),
  );
});

describe("what a stage requires", () => {
  const nothing = {
    contactId: Option.none(),
    owner: Option.none(),
    value: Option.none(),
    closeOn: Option.none(),
    competitors: [],
    productIds: [],
  };
  const requiredFields = Pipeline.RequiredField.literals;

  it("is missing where it is not given, and an empty list is not", () => {
    expect(Opportunity.missingFor(nothing, { requiredFields })).toEqual(requiredFields);
    expect(
      Opportunity.missingFor(
        { ...nothing, owner: Option.some(ana), competitors: ["Kilns Pty Ltd"] },
        { requiredFields },
      ),
    ).toEqual(["contactId", "value", "closeOn", "productIds"]);
  });
});
