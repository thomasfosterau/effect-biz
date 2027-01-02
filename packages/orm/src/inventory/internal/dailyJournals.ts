/** What companies chose of their journals of stock, and what is collected for them: the tables, and what reads and writes them. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  lifecycleTools,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Repository from "../../Repository.js";
import * as Tables from "../../Tables.js";

const ChoiceId = Id.make("DailyJournalsId");

/** What a company chose. */
class Choice extends Schema.Class<Choice, { readonly brand: unique symbol }>(
  "@effect-biz/orm/inventory/DailyJournals/Choice",
)({
  id: ChoiceId,
  companyId: Tenancy.CompanyId,
  changes: Schema.Array(DailyJournals.Change),
  audit: Audit.AuditFields,
}) {}

const DayId = Id.make("StockDayId");

/** What is collected of a company's day. */
class Day extends Schema.Class<Day, { readonly brand: unique symbol }>(
  "@effect-biz/orm/inventory/DailyJournals/Day",
)({
  id: DayId,
  companyId: Tenancy.CompanyId,
  date: CalendarDate.CalendarDate,
  /** What is to go in the next journal. */
  collected: Schema.Array(DailyJournals.Part),
  /** What is in the journal that is being posted, until it is settled. */
  taken: Schema.Array(DailyJournals.Part),
  /** How many journals were taken. */
  number: Schema.Int,
  /** Whether either has something in it. */
  isWaiting: Schema.Boolean,
  audit: Audit.AuditFields,
}) {}

const tables = Tables.make((declare) => {
  const choices = declare.entity("inventory_daily_journals", ChoiceId, {
    companyId: declare.id(Tenancy.CompanyId),
    changes: declare.json(Choice.fields.changes),
  });
  const days = declare.entity("inventory_stock_days", DayId, {
    companyId: declare.id(Tenancy.CompanyId),
    date: declare.text(CalendarDate.CalendarDate),
    collected: declare.json(Day.fields.collected),
    taken: declare.json(Day.fields.taken),
    number: declare.integer(Day.fields.number),
    isWaiting: declare.boolean(),
  });
  return {
    choices,
    days,
    indexes: [
      declare.index(choices, "company_key", [choices.tenantId, choices.companyId], {
        unique: true,
      }),
      declare.index(days, "date_key", [days.tenantId, days.companyId, days.date], {
        unique: true,
      }),
      declare.index(days, "waiting_idx", [days.tenantId, days.companyId, days.isWaiting]),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "inventory-daily-journals",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_daily_journals",
      declared: Effect.map(tables, ({ choices, days, indexes }) => [choices, days, ...indexes]),
    },
  ],
});

/** A day with other contents, which waits while there are any. */
const withContents = (
  day: Day,
  contents: Partial<Pick<Day, "collected" | "taken" | "number">>,
): Day => {
  const next = { ...fieldsOf(day), ...contents };
  return new Day({
    ...next,
    isWaiting: Array.isReadonlyArrayNonEmpty([...next.collected, ...next.taken]),
  });
};

/** What `DailyJournals` and `CollectedPostings` call. */
export const implementations = Effect.fnUntraced(function* () {
  const { choices, days } = yield* tables;
  const choiceRepository = yield* Repository.make({
    table: choices,
    entity: Entity.make(DailyJournals.ENTITY, Choice),
    filterable: { companyId: "id" },
  });
  const dayRepository = yield* Repository.make({
    table: days,
    entity: Entity.make(DailyJournals.DAY, Day),
    filterable: { companyId: "id", date: "text", isWaiting: "boolean" },
  });
  const companies = yield* Company.CompanyRepository;
  const { ids, recorder, unitOfWork } = yield* lifecycleTools;
  const withIds = Effect.provideService(Id.IdGenerator, ids);
  const choiceStore = documents(DailyJournals.ENTITY, choiceRepository, recorder);
  const dayStore = documents(DailyJournals.DAY, dayRepository, recorder);

  const choiceOf = (companyId: Tenancy.CompanyId) =>
    choiceRepository.find({ eq: { companyId } }, { limit: 1 }).pipe(
      Effect.catchTag("ValidationError", Effect.die),
      Effect.map(({ items }) => Array.head(items)),
    );
  const changesOf = (choice: Option.Option<Choice>) =>
    Option.match(choice, { onNone: () => [], onSome: ({ changes }) => changes });
  const changes = Effect.map(Effect.flatMap(Tenancy.currentCompany, choiceOf), changesOf);

  const dayOf = (companyId: Tenancy.CompanyId, date: CalendarDate.CalendarDate) =>
    dayRepository.find({ eq: { companyId, date } }, { limit: 1 }).pipe(
      Effect.catchTag("ValidationError", Effect.die),
      Effect.map(({ items }) => Array.head(items)),
    );

  const daily: DailyJournals.Implementation = {
    changes,
    choose: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* withIds(Id.generate(ChoiceId));
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const today = yield* Effect.flatMap(companies.get(companyId), todayAt);
          const current = yield* choiceOf(companyId);
          const next = yield* Effect.fromResult(
            DailyJournals.choose(changesOf(current), input, today),
          );
          const events = [happened(DailyJournals.Chosen, { companyId, changes: next })];
          const stored = yield* Option.match(current, {
            onNone: () =>
              Effect.flatMap(Audit.created, (audit) =>
                choiceStore.insert({
                  next: new Choice({ id, companyId, changes: next, audit }),
                  events,
                }),
              ),
            onSome: (choice) =>
              choiceStore.save(choice, {
                next: new Choice({ ...fieldsOf(choice), changes: next }),
                events,
              }),
          });

          return stored.changes;
        }),
      );
    }),
  };

  const collection: DailyJournals.Collection = {
    eachOn: (day) => Effect.map(changes, (all) => DailyJournals.eachOn(all, day)),
    collect: Effect.fnUntraced(function* (date, parts) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* withIds(Id.generate(DayId));
      yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* dayOf(companyId, date);
          yield* Option.match(current, {
            onNone: () =>
              Effect.flatMap(Audit.created, (audit) =>
                dayStore.insert({
                  next: new Day({
                    id,
                    companyId,
                    date,
                    collected: DailyJournals.addParts([], parts),
                    taken: [],
                    number: 0,
                    isWaiting: true,
                    audit,
                  }),
                  events: [],
                }),
              ),
            onSome: (day) =>
              dayStore.save(day, {
                next: withContents(day, {
                  collected: DailyJournals.addParts(day.collected, parts),
                }),
                events: [],
              }),
          });
        }),
      );
    }),
    waiting: Effect.fnUntraced(function* (to) {
      const companyId = yield* Tenancy.currentCompany;
      const found = yield* everyPage((page) =>
        dayRepository.find(
          {
            eq: { companyId, isWaiting: true },
            range: { date: { lte: to } },
            sort: [{ field: "date" }],
          },
          page,
        ),
      ).pipe(Effect.catchTag("ValidationError", Effect.die));

      return Array.map(found, ({ date }) => date);
    }),
    take: Effect.fnUntraced(function* (date) {
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const day = Option.filter(yield* dayOf(companyId, date), ({ isWaiting }) => isWaiting);
          if (Option.isNone(day)) return Option.none();
          const { taken, collected, number } = day.value;
          // What was taken and not settled may be in the ledger already, so it stays as it is.
          const next = Array.isReadonlyArrayNonEmpty(taken)
            ? day.value
            : withContents(day.value, { taken: collected, collected: [], number: number + 1 });
          yield* dayStore.save(day.value, { next, events: [] });

          return Option.some({ date, number: next.number, parts: next.taken });
        }),
      );
    }),
    settle: Effect.fnUntraced(function* ({ date, number }) {
      const companyId = yield* Tenancy.currentCompany;
      yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const day = yield* dayOf(companyId, date);
          if (Option.isNone(day) || day.value.number !== number) return;
          yield* dayStore.save(day.value, {
            next: withContents(day.value, { taken: [] }),
            events: [],
          });
        }),
      );
    }),
  };
  return { daily, collection };
});
