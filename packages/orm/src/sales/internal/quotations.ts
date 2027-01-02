/** What `Quotations` does, over the stores. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import {
  changer,
  type Decided,
  documents,
  everyPage,
  expecting,
  fieldsOf,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import { violation } from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import { drafter } from "./drafter.js";
import { SalesStores } from "./stores.js";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";

const dependencies = Effect.all(
  {
    repository: SalesStores.from("quotations"),
    drafts: drafter(Quotation.ENTITY),
    companies: Effect.service(Company.CompanyRepository),
    numbers: Effect.service(NumberSequence.NumberSequences),
    gate: Effect.service(ApprovalGate.ApprovalGate),
    settings: Effect.service(SalesSettings.SalesSettings),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
  },
  { concurrency: 1 },
);

const mark = (reason: Option.Option<string> = Option.none()) =>
  Effect.map(Audit.stamp, (stamp) => Option.some({ ...stamp, reason }));

/** Refuses a quotation whose last day has passed. */
const checkValid = (quotation: Quotation.Quotation, company: Company.Company) =>
  Effect.flatMap(todayAt(company), (today) =>
    Quotation.isExpired(quotation, today)
      ? Effect.fail(
          violation("quotation-expired", "The quotation's last day has passed", {
            validUntil: quotation.validUntil,
          }),
        )
      : Effect.void,
  );

const providerOf = ({
  repository,
  drafts,
  companies,
  numbers,
  gate,
  settings,
  unitOfWork,
  recorder,
}: Effect.Success<typeof dependencies>): Quotations.Implementation => {
  const store = documents(Quotation.ENTITY, repository, recorder);

  const namedOf = QuotationEvent.payloadOf;

  const change = changer(store, companies, unitOfWork);

  const decided = (
    current: Quotation.Quotation,
    changes: Partial<Quotation.Quotation>,
    event: DomainEvent.DomainEvent<string, ReturnType<typeof namedOf>, unknown>,
  ): Decided<Quotation.Quotation> => {
    const next = new Quotation.Quotation({ ...fieldsOf(current), ...changes });
    return { next, events: [happened(event, namedOf(next))] };
  };

  /** Changes a draft. */
  const edit = <E, R>(
    load: ReturnType<typeof store.load>,
    command: string,
    changesOf: (
      current: Quotation.Quotation,
      company: Company.Company,
    ) => Effect.Effect<Partial<Quotation.Quotation>, E, R>,
  ) =>
    change(load, (current, company) =>
      expecting(Quotation.ENTITY, current, ["draft"], command).pipe(
        Effect.andThen(changesOf(current, company)),
        Effect.map((changes) => decided(current, changes, QuotationEvent.Updated)),
      ),
    );

  const validFrom = (day: CalendarDate.CalendarDate) =>
    CalendarDate.addDays(day, settings.quotationDays);

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: Quotation.QuotationId, version?: number) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          const stored = yield* repository[verb](id, current.audit.version);
          yield* store
            .record(stored, [
              happened(
                verb === "archive" ? QuotationEvent.Archived : QuotationEvent.Restored,
                namedOf(stored),
              ),
            ])
            .pipe(Tenancy.withCompany(stored.companyId));

          return stored;
        }),
      );
    });

  const expire = (id: Quotation.QuotationId) =>
    change(store.load(id), (current, company) =>
      Effect.gen(function* () {
        const isDue =
          current.status === "sent" && Quotation.isExpired(current, yield* todayAt(company));

        // Answered, or expired by another run, since it was found.
        return isDue
          ? decided(current, { status: "expired", closed: yield* mark() }, QuotationEvent.Expired)
          : { next: current, events: [] };
      }),
    );

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* drafts.generate(Quotation.QuotationId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const today = yield* todayAt(company);
          const { fields } = yield* drafts.opened(company, input, today);
          const next = new Quotation.Quotation({
            ...fields,
            id,
            number: yield* numbers.next(companyId, Quotation.documentType),
            revision: 1,
            validUntil: input.validUntil ?? validFrom(today),
            terms: Option.fromUndefinedOr(input.terms),
            status: "draft",
            sent: Option.none(),
            closed: Option.none(),
            revisions: [],
            orderId: Option.none(),
            audit: yield* Audit.created,
          });
          return yield* store.insert({
            next,
            events: [happened(QuotationEvent.Created, namedOf(next))],
          });
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* drafts.checkConditions(query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, given, version) {
      const { validUntil, terms, ...input } = given;
      return yield* edit(store.load(id, version), "update", (current, company) =>
        Effect.map(drafts.updated(company, current, input), (next) => ({
          ...next,
          validUntil: validUntil ?? current.validUntil,
          terms: terms ?? current.terms,
        })),
      );
    }),
    addLine: Effect.fnUntraced(function* (id, input, version) {
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        drafts.withLines(company, current, [input]),
      );
    }),
    updateLine: Effect.fnUntraced(function* (id, lineId, input, version) {
      return yield* edit(store.load(id, version), "update-line", (current, company) =>
        drafts.withLine(company, current, lineId, input),
      );
    }),
    removeLine: Effect.fnUntraced(function* (id, lineId, version) {
      return yield* edit(store.load(id, version), "remove-line", (current, company) =>
        drafts.withoutLine(company, current, lineId),
      );
    }),
    reprice: Effect.fnUntraced(function* (id, version) {
      return yield* edit(store.load(id, version), "reprice", (current, company) =>
        Effect.flatMap(todayAt(company), (today) =>
          drafts.priced(company, current, undefined, today),
        ),
      );
    }),
    send: Effect.fnUntraced(function* (id, version) {
      const asked = yield* store.load(id, version);
      const company = yield* companies.get(asked.companyId);
      yield* expecting(Quotation.ENTITY, asked, ["draft"], "send");
      if (!Array.isReadonlyArrayNonEmpty(asked.lines)) {
        return yield* violation("no-lines", "There is nothing on it");
      }
      yield* checkValid(asked, company);
      if (Line.needsApproval(asked.lines)) {
        const answer = yield* gate.check({
          step: "send-quotation",
          entity: Quotation.ENTITY,
          id,
          version: asked.audit.version,
          companyId: asked.companyId,
          amount: asked.totals.payable,
        });
        if (answer === "pending") {
          return yield* violation("approval-pending", "Its prices wait for approval");
        }
      }
      // What was approved is what is sent.
      return yield* change(store.load(id, asked.audit.version), (current) =>
        Effect.gen(function* () {
          const parties = yield* drafts.snapshots(company, {
            billToId: current.billTo.partyId,
            shipToId: current.shipTo.partyId,
          });
          const lines = yield* drafts.settled(
            {
              ...fieldsOf(current),
              documentType: Quotation.documentType,
              on: yield* todayAt(company),
            },
            current.lines,
            (line, dimensions) => new Line.Line({ ...fieldsOf(line), dimensions }),
          );

          return decided(
            current,
            {
              ...parties,
              status: "sent",
              sent: yield* mark(),
              lines: Array.map(lines, Line.approved),
            },
            QuotationEvent.Sent,
          );
        }),
      );
    }),
    accept: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* expecting(Quotation.ENTITY, current, ["sent"], "accept");
          yield* checkValid(current, company);

          return decided(
            current,
            { status: "accepted", closed: yield* mark() },
            QuotationEvent.Accepted,
          );
        }),
      );
    }),
    decline: Effect.fnUntraced(function* (id, given, version) {
      const reason = Option.fromUndefinedOr(given);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(Quotation.ENTITY, current, ["sent"], "decline");

          return decided(
            current,
            { status: "declined", closed: yield* mark(reason) },
            QuotationEvent.Declined,
          );
        }),
      );
    }),
    expireDue: Effect.gen(function* () {
      const companyId = yield* Tenancy.currentCompany;
      const today = yield* todayAt(yield* companies.get(companyId));
      const due = yield* everyPage((page) =>
        repository.find(
          { eq: { companyId, status: "sent" }, range: { validUntil: { lt: today } } },
          page,
        ),
      );
      const expired = yield* Effect.forEach(due, ({ id }) => expire(id), { concurrency: 1 });

      return Array.map(
        Array.filter(expired, ({ status }) => status === "expired"),
        ({ id }) => id,
      );
    }).pipe(Effect.withSpan("Quotations.expireDue")),
    revise: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* expecting(Quotation.ENTITY, current, ["sent", "declined", "expired"], "revise");
          const today = yield* todayAt(company);
          const { at, by } = yield* Audit.stamp;

          return decided(
            current,
            {
              status: "draft",
              revision: current.revision + 1,
              revisions: [
                ...current.revisions,
                new Quotation.Revision({ ...fieldsOf(current), revisedAt: at, revisedBy: by }),
              ],
              sent: Option.none(),
              closed: Option.none(),
              validUntil: Quotation.isExpired(current, today)
                ? validFrom(today)
                : current.validUntil,
            },
            QuotationEvent.Revised,
          );
        }),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What a provider writes of `Quotations`. */
export const quotations = Effect.map(dependencies, providerOf);
