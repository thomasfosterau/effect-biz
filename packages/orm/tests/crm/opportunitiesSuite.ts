/** What the pipeline and opportunity services do, whatever stores them. */
import { eventsOf } from "../../../core/tests/trail.fixtures.ts";
import { expect } from "vite-plus/test";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as TestClock from "effect/testing/TestClock";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import type * as Forecast from "@thomasfosterau/effect-biz/crm/Forecast";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
import * as OpportunityEvent from "@thomasfosterau/effect-biz/crm/OpportunityEvent";
import * as OpportunitySubscriber from "../../src/crm/OpportunitySubscriber.ts";
import * as Pipeline from "@thomasfosterau/effect-biz/crm/Pipeline";
import * as PipelineEvent from "@thomasfosterau/effect-biz/crm/PipelineEvent";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import {
  as,
  company,
  handleAll,
  hour,
  organisation,
  otherCompany,
  otherTenant,
  refusalsOf,
  takeEvents,
  tenant,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";
import { CrmStores } from "../../src/crm/internal/stores.ts";
import { isOpportunityOf } from "./matching.ts";

const events = Effect.map(
  takeEvents([...eventsOf(PipelineEvent), ...eventsOf(OpportunityEvent)]),
  (found) => Array.map(found, ({ type }) => type.replace("crm.", "")),
);

const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });
const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));
const nzd = (amount: string) => Money.make(Decimal.make(amount), Currency.make("NZD"));
const show = ({ amount, currency }: Money.Money) => `${BigDecimal.format(amount)} ${currency}`;
const day = (value: string) => CalendarDate.CalendarDate.make(value);

const lee: Party.Account = { type: "User", id: "lee" };
const kim: Party.Account = { type: "User", id: "kim" };

const ThreeStages = Schema.toType(Schema.Tuple([Pipeline.Stage, Pipeline.Stage, Pipeline.Stage]));

/** A pipeline of three stages: 10%, 50% (which needs a value) and 80%. */
const newPipeline = Effect.fnUntraced(function* () {
  const pipelines = yield* Pipelines.Pipelines;
  const pipeline = yield* pipelines.create({
    name: "New business",
    stages: [
      { name: "Qualified", probability: percent("10"), rotsAfterDays: 14 },
      { name: "Proposal", probability: percent("50"), requiredFields: ["value"], rotsAfterDays: 7 },
      { name: "Negotiation", probability: percent("80") },
    ],
  });
  const stages = yield* Schema.decodeUnknownEffect(ThreeStages)(pipeline.stages);

  return { pipeline, stages };
});

const newParty = Effect.fnUntraced(function* (name: string) {
  const parties = yield* Parties.Parties;

  return (yield* parties.create({ details: organisation(name) })).id;
});

/** The fields a refusal says are wrong. */
const pathsOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Struct({ issues: Schema.Array(Schema.Struct({ path: Schema.Unknown })) }),
      ),
    ),
    Effect.map(({ issues }) => Array.map(issues, ({ path }) => path)),
  );

const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");
const beta = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d2");
const pipelineId = Pipeline.PipelineId.make("0190a6e4-1c2d-7abc-8def-0000000000e1");
const first = Pipeline.StageId.make("0190a6e4-1c2d-7abc-8def-0000000000f1");
const second = Pipeline.StageId.make("0190a6e4-1c2d-7abc-8def-0000000000f2");

/** An opportunity at version 1, as one of the variants a query tells apart. */
const newOpportunity = Effect.fnUntraced(function* (
  variant: Partial<Opportunity.Opportunity> = {},
) {
  const audit = yield* Audit.created;

  return new Opportunity.Opportunity({
    id: yield* Id.generate(Opportunity.OpportunityId),
    companyId: company,
    name: "Forty chairs",
    partyId: acme,
    contactId: Option.none(),
    owner: Option.none(),
    pipelineId,
    stageId: first,
    value: Option.none(),
    closeOn: Option.none(),
    probability: Option.none(),
    competitors: [],
    productIds: [],
    leadId: Option.none(),
    status: "open",
    closing: Option.none(),
    history: [new Opportunity.StageEntry({ stageId: first, at: hour(0), by: "ana" })],
    openedAt: hour(0),
    lastActivityAt: hour(0),
    extensions: {},
    audit,
    ...variant,
  });
});

const chair = Product.ProductId.make("0190a6e4-1c2d-7abc-8def-000000000101");
const desk = Product.ProductId.make("0190a6e4-1c2d-7abc-8def-000000000102");

/** Records that a customer accepted a quotation for an opportunity. */
const accepted = Effect.fnUntraced(function* (
  opportunityId: Option.Option<Opportunity.OpportunityId>,
  companyId = company,
) {
  const recorder = yield* EventRecorder.EventRecorder;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;
  const quotationId = yield* Id.generate(Quotation.QuotationId);
  yield* UnitOfWork.within(
    unitOfWork,
    recorder.record(
      QuotationEvent.Accepted.of({
        aggregate: { kind: Quotation.ENTITY, id: quotationId, version: 1 },
        payload: {
          quotationId,
          number: NumberSequence.DocumentNumber.make("QU-1"),
          revision: 1,
          companyId,
          customerId: acme,
          opportunityId,
        },
      }),
    ),
  );
});

const amountsOf = ({ count, total, weighted }: Forecast.Line) => [
  count,
  show(total),
  show(weighted),
];

export const opportunitiesSuite = <E>(storage: Storage<E>): void =>
  suite("opportunities", storage, (test) => {
    Array.forEach(
      Testing.repositoryContract({
        repository: CrmStores.from("opportunities"),
        make: newOpportunity(),
        change: (opportunity) =>
          new Opportunity.Opportunity({
            ...Struct.omit(opportunity, ["value"]),
            value: Option.some(aud("12.50")),
          }),
      }),
      (contractCase) => test(contractCase.name, () => contractCase.run),
    );

    test("finds exactly the opportunities that match", () =>
      Effect.gen(function* () {
        const repository = yield* CrmStores.from("opportunities");
        const all = yield* Effect.forEach(
          [
            {},
            { partyId: beta, contactId: Option.some(acme) },
            { partyId: beta, owner: Option.some(lee), name: "Ten 100% wool rugs" },
            { partyId: beta, owner: Option.some({ type: "System", id: "lee" }) },
            { partyId: beta, closeOn: Option.some(day("2026-03-01")) },
            { partyId: beta, closeOn: Option.some(day("2026-03-31")) },
            { partyId: beta, stageId: second, lastActivityAt: hour(3) },
          ],
          newOpportunity,
          { concurrency: 1 },
        );
        yield* Effect.forEach(all, repository.insert, { concurrency: 1, discard: true });
        const cases: ReadonlyArray<readonly [Opportunity.OpportunityQuery, number]> = [
          [{ partyIds: [acme] }, 2],
          [{ partyIds: [acme, beta] }, 7],
          [{ partyIds: [] }, 0],
          [{ owners: [lee] }, 1],
          [{ owners: [kim, lee] }, 1],
          [{ owners: [] }, 0],
          [{ closing: { from: day("2026-03-01"), to: day("2026-03-31") } }, 2],
          [{ closing: { from: day("2026-03-02") } }, 1],
          [{ closing: { to: day("2026-03-30") } }, 1],
          [{ closing: {} }, 2],
          [{ inactive: [{ stageId: first, before: hour(1) }] }, 6],
          [
            {
              inactive: [
                { stageId: first, before: hour(0) },
                { stageId: second, before: hour(4) },
              ],
            },
            1,
          ],
          [{ inactive: [] }, 0],
        ];
        yield* Effect.forEach(
          cases,
          ([query, count]) =>
            Effect.map(repository.find(query), ({ items }) => {
              const found = Array.map(items, ({ id }) => id);
              const expected = Array.map(
                Array.filter(all, (each) => isOpportunityOf(each, query)),
                ({ id }) => id,
              );
              expect({ query, found }).toEqual({ query, found: expected });
              expect({ query, count: found.length }).toEqual({ query, count });
            }),
          { concurrency: 1 },
        );
        expect((yield* repository.find({ search: "0% WOOL" })).items).toHaveLength(1);
      }).pipe(as("ana")));

    test("changes a pipeline's stages, and removes none", () =>
      Effect.gen(function* () {
        const pipelines = yield* Pipelines.Pipelines;
        const { pipeline, stages } = yield* newPipeline();
        const [qualified, proposal, negotiation] = stages;
        const keep = ({ id, name, probability }: Pipeline.Stage) => ({ id, name, probability });
        const updated = yield* pipelines.update(pipeline.id, {
          stages: [
            { ...keep(proposal), isRetired: true },
            keep(qualified),
            { name: "Trial", probability: percent("60") },
            keep(negotiation),
          ],
        });
        expect(Array.map(updated.stages, ({ name, isRetired }) => [name, isRetired])).toEqual([
          ["Proposal", true],
          ["Qualified", false],
          ["Trial", false],
          ["Negotiation", false],
        ]);
        const update = (given: Pipeline.UpdateInput) => pipelines.update(pipeline.id, given);
        const removed = yield* Effect.flip(update({ stages: [keep(qualified)] }));
        expect(removed).toMatchObject({ code: "crm.stage-removed" });
        const everything = Array.map(updated.stages, keep);
        expect(
          yield* refusalsOf([
            update({ stages: [keep(qualified), ...everything] }),
            update({ stages: [{ ...keep(qualified), id: first }, ...everything] }),
            update({
              stages: [
                { ...keep(qualified), isRetired: true },
                { ...keep(proposal), isRetired: true },
              ],
            }),
            pipelines.create({
              name: "Never",
              stages: [{ name: "Shut", probability: percent("1"), isRetired: true }],
            }),
            pipelines.create({
              name: "Too sure",
              stages: [{ name: "Certain", probability: percent("100.01") }],
            }),
          ]),
        ).toEqual([
          "ValidationError",
          "ValidationError",
          "BusinessRuleViolation",
          "ValidationError",
          "ValidationError",
        ]);
        yield* update({ name: "New business" });
        yield* pipelines.archive(pipeline.id);
        yield* pipelines.restore(pipeline.id);
        expect((yield* pipelines.find({ eq: { companyId: company } })).items).toHaveLength(1);
        expect(yield* events).toEqual([
          "pipeline.created",
          "pipeline.updated",
          "pipeline.archived",
          "pipeline.restored",
        ]);
      }).pipe(as("ana")));

    test("takes an opportunity through its stages, keeping the history", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const { pipeline, stages } = yield* newPipeline();
        const [qualified, proposal, negotiation] = stages;
        yield* events;
        const opened = yield* opportunities.create({
          name: "Forty chairs",
          pipelineId: pipeline.id,
          partyId: yield* newParty("Acme"),
        });
        const { id } = opened;
        expect(opened).toMatchObject({ status: "open", stageId: qualified.id });

        yield* TestClock.adjust("1 day");
        const bare = { stageId: proposal.id };
        expect(yield* pathsOf(opportunities.move(id, bare))).toEqual([["value"]]);
        yield* opportunities.move(id, { ...bare, value: Option.some(aud("5000")) });
        expect(yield* pathsOf(opportunities.update(id, { value: Option.none() }))).toEqual([
          ["value"],
        ]);
        yield* opportunities.move(id, { stageId: negotiation.id });
        yield* opportunities.move(id, { stageId: negotiation.id });
        const won = yield* opportunities.win(id, { reason: "service", note: "They like us." });
        expect(Array.map(won.history, ({ stageId }) => stageId)).toEqual([
          qualified.id,
          proposal.id,
          negotiation.id,
        ]);
        expect(won.closing).toMatchObject(Option.some({ reason: Option.some("service") }));
        expect(
          yield* refusalsOf([
            opportunities.win(id),
            opportunities.lose(id),
            opportunities.update(id, { name: "Fifty chairs" }),
            opportunities.move(id, { stageId: qualified.id }),
          ]),
        ).toEqual(Array.replicate("InvalidTransition", 4));

        const reopened = yield* opportunities.reopen(id);
        expect(reopened).toMatchObject({ status: "open", closing: Option.none() });
        expect((yield* Effect.flip(opportunities.reopen(id)))._tag).toBe("InvalidTransition");
        yield* opportunities.lose(id, { reason: "price" });
        yield* opportunities.archive(id);
        yield* opportunities.restore(id);
        expect(yield* events).toEqual([
          "opportunity.created",
          "opportunity.updated",
          "opportunity.stage-changed",
          "opportunity.stage-changed",
          "opportunity.won",
          "opportunity.reopened",
          "opportunity.lost",
          "opportunity.archived",
          "opportunity.restored",
        ]);
      }).pipe(as("ana")));

    test("opens one only where a pipeline of the company takes it", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const pipelines = yield* Pipelines.Pipelines;
        const { pipeline, stages } = yield* newPipeline();
        const [qualified, proposal, negotiation] = stages;
        const partyId = yield* newParty("Acme");
        const open = (input: Partial<Opportunity.CreateInput> = {}) =>
          opportunities.create({ name: "Chairs", pipelineId: pipeline.id, partyId, ...input });
        expect(yield* pathsOf(open({ stageId: proposal.id }))).toEqual([["value"]]);
        expect(yield* pathsOf(open({ stageId: first }))).toEqual([["stageId"]]);
        expect(yield* pathsOf(open().pipe(as("ana", tenant, otherCompany)))).toEqual([
          ["pipelineId"],
        ]);

        const inFirst = yield* open();
        yield* pipelines.update(pipeline.id, {
          stages: [
            { ...Struct.pick(qualified, ["id", "name", "probability"]), isRetired: true },
            Struct.pick(proposal, ["id", "name", "probability"]),
            Struct.pick(negotiation, ["id", "name", "probability"]),
          ],
        });
        // The first that is not retired, and one in a retired stage goes on.
        expect((yield* open()).stageId).toBe(proposal.id);
        yield* opportunities.update(inFirst.id, { competitors: ["Rival"] });
        yield* opportunities.move(inFirst.id, { stageId: proposal.id });
        const back = yield* Effect.flip(opportunities.move(inFirst.id, { stageId: qualified.id }));
        expect(back).toMatchObject({ code: "crm.stage-retired" });
        yield* pipelines.archive(pipeline.id);
        expect(yield* Effect.flip(open())).toMatchObject({ code: "crm.pipeline-archived" });
      }).pipe(as("ana")));

    test("forecasts what a hand-computed fixture does", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const { pipeline, stages } = yield* newPipeline();
        const [qualified, proposal, negotiation] = stages;
        const partyId = yield* newParty("Acme");
        const open = (stage: Pipeline.Stage, input: Partial<Opportunity.CreateInput>) =>
          opportunities.create({
            name: "Chairs",
            pipelineId: pipeline.id,
            stageId: stage.id,
            partyId,
            ...input,
          });
        const march = day("2026-03-15");
        const april = day("2026-04-01");
        // 10% of 1000.05 is 100.005, which no rounding may touch.
        yield* open(qualified, { value: aud("1000.05"), owner: lee, closeOn: march });
        // Its own 25% in place of its stage's 10%: 50.
        yield* open(qualified, {
          value: aud("200"),
          owner: kim,
          closeOn: april,
          probability: percent("25"),
        });
        // 50% of 3000 is 1500.
        yield* open(proposal, { value: aud("3000"), owner: lee, closeOn: march });
        // 80% of 500 New Zealand dollars is 400.
        yield* open(negotiation, { value: nzd("500"), closeOn: march });
        yield* open(qualified, { owner: lee, closeOn: march });
        const won = yield* open(negotiation, { value: aud("9999"), owner: lee, closeOn: march });
        yield* opportunities.win(won.id);
        const mistake = yield* open(negotiation, { value: aud("9999"), closeOn: march });
        yield* opportunities.archive(mistake.id);

        const all = yield* opportunities.forecast({ pipelineId: pipeline.id });
        expect(Array.map(all.totals, amountsOf)).toEqual([
          [3, "4200.05 AUD", "1650.005 AUD"],
          [1, "500 NZD", "400 NZD"],
        ]);
        expect(Array.map(all.stages, (line) => [line.stageId, ...amountsOf(line)])).toEqual([
          [qualified.id, 2, "1200.05 AUD", "150.005 AUD"],
          [proposal.id, 1, "3000 AUD", "1500 AUD"],
          [negotiation.id, 1, "500 NZD", "400 NZD"],
        ]);
        expect(
          Array.map(all.owners, (line) => [
            Option.getOrNull(Option.map(line.owner, ({ id }) => id)),
            ...amountsOf(line),
          ]),
        ).toEqual([
          [null, 1, "500 NZD", "400 NZD"],
          ["kim", 1, "200 AUD", "50 AUD"],
          ["lee", 2, "4000.05 AUD", "1600.005 AUD"],
        ]);
        expect(all.unvalued).toBe(1);

        const team = yield* opportunities.forecast({
          pipelineId: pipeline.id,
          owners: [lee, kim],
          from: day("2026-03-16"),
          to: april,
        });
        expect(Array.map(team.totals, amountsOf)).toEqual([[1, "200 AUD", "50 AUD"]]);
        expect(team.unvalued).toBe(0);
      }).pipe(as("ana")));

    test("measures how long stages take and what comes of them", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const { pipeline, stages } = yield* newPipeline();
        const [qualified, proposal, negotiation] = stages;
        const partyId = yield* newParty("Acme");
        const from = yield* DateTime.now;
        const open = (value: Money.Money) =>
          opportunities.create({ name: "Chairs", pipelineId: pipeline.id, partyId, value });
        const won = yield* open(aud("1000"));
        const lost = yield* open(aud("50"));
        const skipped = yield* open(aud("20"));
        yield* open(aud("70"));
        yield* TestClock.adjust("2 days");
        yield* opportunities.move(won.id, { stageId: proposal.id });
        yield* opportunities.move(skipped.id, { stageId: negotiation.id });
        yield* TestClock.adjust("2 days");
        yield* opportunities.move(lost.id, { stageId: proposal.id });
        yield* TestClock.adjust("1 day");
        yield* opportunities.lose(lost.id, { reason: "price" });
        yield* opportunities.win(won.id);
        const later = yield* open(aud("1"));

        const metrics = yield* opportunities.metrics({
          pipelineId: pipeline.id,
          from,
          to: later.openedAt,
        });
        expect(metrics).toMatchObject({ opened: 4, open: 2, won: 1, lost: 1 });
        expect(Array.map(metrics.wonValue, show)).toEqual(["1000 AUD"]);
        expect(metrics.averageTimeToWin).toEqual(Option.some(Duration.days(5)));
        expect(
          Array.map(metrics.stages, ({ averageTime, ...stage }) => ({
            ...stage,
            hours: Option.getOrNull(Option.map(averageTime, Duration.toHours)),
          })),
        ).toEqual([
          // Stays of two, four and two days; the fourth has not ended.
          { stageId: qualified.id, entered: 4, advanced: 3, lost: 0, hours: 64 },
          // Three days until it was won, and one until it was lost.
          { stageId: proposal.id, entered: 2, advanced: 1, lost: 1, hours: 48 },
          { stageId: negotiation.id, entered: 1, advanced: 0, lost: 0, hours: null },
        ]);
        expect((yield* opportunities.metrics({ pipelineId: pipeline.id })).opened).toBe(5);
      }).pipe(as("ana")));

    test("finds those going cold, until something is done about them", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const opportunities = yield* Opportunities.Opportunities;
        const { pipeline, stages } = yield* newPipeline();
        const [, proposal, negotiation] = stages;
        const partyId = yield* newParty("Acme");
        const open = (name: string, stage: Pipeline.Stage) =>
          opportunities.create({
            name,
            pipelineId: pipeline.id,
            stageId: stage.id,
            partyId,
            value: aud("1"),
          });
        const cold = yield* open("Cold", proposal);
        yield* open("Called", proposal);
        yield* open("Never rots", negotiation);
        const rotting = Effect.map(opportunities.findRotting(pipeline.id), ({ items }) =>
          Array.map(items, ({ name }) => name),
        );
        yield* TestClock.adjust("8 days");
        expect(yield* rotting).toEqual(["Cold", "Called"]);
        const called = yield* opportunities.find({ search: "called" });
        yield* activities.log({
          type: "call",
          subject: "Called",
          relatedTo: [
            ...Array.map(called.items, ({ id }) => ({ type: "Opportunity", id })),
            { type: "Opportunity", id: cold.id, system: "another" },
            { type: "Opportunity", id: "not an id" },
          ],
        });
        yield* handleAll(yield* OpportunitySubscriber.noteActivities);
        expect(yield* rotting).toEqual(["Cold"]);
      }).pipe(as("ana")));

    test("keeps the products of interest, each once, and a stage may require them", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const pipelines = yield* Pipelines.Pipelines;
        const pipeline = yield* pipelines.create({
          name: "Products",
          stages: [
            { name: "Interested", probability: percent("10"), requiredFields: ["productIds"] },
          ],
        });
        const input = {
          name: "Chairs",
          pipelineId: pipeline.id,
          partyId: yield* newParty("Acme"),
        };
        expect(yield* pathsOf(opportunities.create(input))).toEqual([["productIds"]]);
        const { id } = yield* opportunities.create({ ...input, productIds: [chair, desk, chair] });
        expect((yield* opportunities.get(id)).productIds).toEqual([chair, desk]);
        expect(yield* pathsOf(opportunities.update(id, { productIds: [] }))).toEqual([
          ["productIds"],
        ]);
        yield* opportunities.update(id, { productIds: [desk] });
        expect((yield* opportunities.get(id)).productIds).toEqual([desk]);
      }).pipe(as("ana")));

    test("wins the open opportunity of a quotation that is accepted, and no other", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const { pipeline } = yield* newPipeline();
        const partyId = yield* newParty("Acme");
        const open = (name: string) =>
          opportunities.create({ name, pipelineId: pipeline.id, partyId, value: aud("1") });
        const [quoted, lost, archived, others, unquoted] = [
          yield* open("Quoted"),
          yield* open("Lost"),
          yield* open("Archived"),
          yield* open("Another company's quotation"),
          yield* open("Not quoted"),
        ];
        yield* opportunities.lose(lost.id, { reason: "price" });
        yield* opportunities.archive(archived.id);
        yield* takeEvents([OpportunityEvent.Won]);

        yield* accepted(Option.some(quoted.id));
        yield* accepted(Option.some(lost.id));
        yield* accepted(Option.some(archived.id));
        yield* accepted(Option.some(others.id), otherCompany);
        yield* accepted(Option.some(yield* Id.generate(Opportunity.OpportunityId)));
        yield* accepted(Option.none());
        yield* handleAll(yield* OpportunitySubscriber.winAccepted);

        const all = [quoted, lost, archived, others, unquoted];
        const now = yield* Effect.forEach(all, ({ id }) => opportunities.get(id), {
          concurrency: 1,
        });
        expect(Array.map(now, ({ status }) => status)).toEqual([
          "won",
          "lost",
          "open",
          "open",
          "open",
        ]);
        expect(yield* takeEvents([OpportunityEvent.Won])).toMatchObject([
          { aggregate: { id: quoted.id } },
        ]);
      }).pipe(as("ana")));

    test("opens an opportunity for the party a lead becomes, or does neither", () =>
      Effect.gen(function* () {
        const leads = yield* Leads.Leads;
        const opportunities = yield* Opportunities.Opportunities;
        const { pipeline, stages } = yield* newPipeline();
        const [, proposal] = stages;
        const lead = yield* leads.create({
          person: { givenName: "Sam" },
          organisationName: "Acme",
          source: "referral",
        });
        const input = { name: "Chairs", pipelineId: pipeline.id };
        expect(
          yield* pathsOf(opportunities.convertLead(lead.id, { ...input, stageId: proposal.id })),
        ).toEqual([["value"]]);
        expect((yield* leads.get(lead.id)).status).toBe("new");

        const made = yield* opportunities.convertLead(lead.id, input);
        const conversion = yield* Effect.fromOption(made.lead.conversion);
        expect(made.opportunity).toMatchObject({
          partyId: conversion.partyId,
          contactId: conversion.contactId,
          leadId: Option.some(lead.id),
        });
        expect((yield* opportunities.get(made.opportunity.id)).leadId).toEqual(
          Option.some(lead.id),
        );
      }).pipe(as("ana")));

    test("follows a merge, and tells a segment who is in a stage", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const parties = yield* Parties.Parties;
        const segments = yield* Segments.Segments;
        const { pipeline, stages } = yield* newPipeline();
        const [qualified, proposal] = stages;
        const [buyer, contact, survivor] = [
          yield* newParty("Buyer"),
          yield* newParty("Contact"),
          yield* newParty("Survivor"),
        ];
        const { id } = yield* opportunities.create({
          name: "Chairs",
          pipelineId: pipeline.id,
          partyId: buyer,
          contactId: contact,
        });
        const inStage = (stage: Pipeline.Stage) =>
          Effect.map(
            segments.preview({
              opportunityStages: { pipelineId: pipeline.id, stageIds: [stage.id] },
            }),
            ({ items }) => Array.map(items, ({ displayName }) => displayName),
          );
        expect(yield* inStage(qualified)).toEqual(["Buyer", "Contact"]);
        expect(yield* inStage(proposal)).toEqual([]);

        yield* parties.merge(survivor, [buyer]);
        yield* handleAll(yield* OpportunitySubscriber.repointMerged);
        expect(yield* opportunities.get(id)).toMatchObject({
          partyId: survivor,
          contactId: Option.some(contact),
        });
        expect(yield* inStage(qualified)).toEqual(["Contact", "Survivor"]);
        yield* opportunities.lose(id);
        expect(yield* inStage(qualified)).toEqual([]);

        const settled = yield* opportunities.create({
          name: "Tables",
          pipelineId: pipeline.id,
          partyId: buyer,
        });
        expect(settled.partyId).toBe(survivor);
        expect(
          (yield* opportunities.update(settled.id, { contactId: Option.some(buyer) })).contactId,
        ).toEqual(Option.some(survivor));
      }).pipe(as("ana")));

    test("refuses who may not, and what another tenant holds", () =>
      Effect.gen(function* () {
        const opportunities = yield* Opportunities.Opportunities;
        const pipelines = yield* Pipelines.Pipelines;
        const { pipeline, stages } = yield* newPipeline().pipe(as("ana"));
        const [qualified] = stages;
        const partyId = yield* newParty("Acme").pipe(as("ana"));
        const input = { name: "Chairs", pipelineId: pipeline.id, partyId };
        const { id } = yield* opportunities.create(input).pipe(as("ana"));
        const forecast = { pipelineId: pipeline.id };
        expect(
          yield* refusalsOf([
            pipelines.create({
              name: "Mine",
              stages: [{ name: "One", probability: percent("1") }],
            }),
            pipelines.get(pipeline.id),
            pipelines.find({}),
            pipelines.update(pipeline.id, { name: "Mine" }),
            pipelines.archive(pipeline.id),
            pipelines.restore(pipeline.id),
            opportunities.create(input),
            opportunities.get(id),
            opportunities.find({}),
            opportunities.findRotting(pipeline.id),
            opportunities.update(id, {}),
            opportunities.move(id, { stageId: qualified.id }),
            opportunities.win(id),
            opportunities.lose(id),
            opportunities.reopen(id),
            opportunities.archive(id),
            opportunities.restore(id),
            opportunities.forecast(forecast),
            opportunities.metrics(forecast),
          ]).pipe(as("lee")),
        ).toEqual(Array.replicate("Forbidden", 19));
        expect(
          yield* refusalsOf([
            pipelines.get(pipeline.id),
            opportunities.get(id),
            opportunities.forecast(forecast),
            opportunities.create(input),
          ]).pipe(as("ana", otherTenant)),
        ).toEqual(Array.replicate("NotFound", 4));
      }));
  });
