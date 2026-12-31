/**
 * The quotation service: writes quotations, prices them from the catalogue,
 * and takes them from a draft to an answer.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./QuotationEvent`)
 * in one unit of work. `SalesOrders.createFromQuotation` turns an accepted one
 * into an order.
 *
 * See {@link Quotations} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import type * as DomainEvent from "../DomainEvent.js";
import * as EventRecorder from "../EventRecorder.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as ApprovalGate from "./ApprovalGate.js";
import * as Documents from "./internal/documents.js";
import {
  authorizing,
  type Decided,
  documents,
  everyPage,
  expecting,
  happened,
  todayAt,
  validated,
} from "../internal/service.js";
import { violation } from "./internal/service.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";
import * as QuotationEvent from "./QuotationEvent.js";
import * as QuotationRepository from "./QuotationRepository.js";
import * as SalesSettings from "./SalesSettings.js";
import { fieldsOf } from "../internal/copying.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "override-price",
  "send",
  "answer",
  "expire",
  "archive",
  "restore",
] as const;

/** What a caller may do with quotations. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `Quotation::"<id>"` or
 * `Quotation::"*"`, for the host's `AuthorizationModel`. Setting a price or a
 * discount by hand asks for `override-price` too, and accepting and declining
 * both ask for `answer`.
 */
export const actions: Authorization.Catalogue<"quotation", Verb> = Authorization.catalogue({
  resource: "quotation",
  entityType: Quotation.ENTITY,
  verbs,
});

/** What reading one fails with. */
export type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** What a command fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<Quotation.Quotation, ChangeError, Parties.CallContext>;

/** The quotation service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts a quotation for the current company, priced as of today. */
  readonly create: (
    input: Quotation.CreateInput,
  ) => Effect.Effect<
    Quotation.Quotation,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id, archived or not. */
  readonly get: (
    id: Quotation.QuotationId,
  ) => Effect.Effect<Quotation.Quotation, ReadError, Parties.CallContext>;
  /** One page of the tenant's that match. */
  readonly find: (
    query: QuotationRepository.QuotationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Quotation.Quotation>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Changes a draft. What its prices depend on prices it again, as of the day it was priced on. */
  readonly update: (
    id: Quotation.QuotationId,
    input: Quotation.UpdateInput,
    version?: number,
  ) => Changed;
  /** Adds a line to a draft, at the end. */
  readonly addLine: (id: Quotation.QuotationId, input: Line.LineInput, version?: number) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: Quotation.QuotationId,
    lineId: Line.LineId,
    input: Line.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft. */
  readonly removeLine: (
    id: Quotation.QuotationId,
    lineId: Line.LineId,
    version?: number,
  ) => Changed;
  /** Prices a draft as of today. Prices set by hand stay. */
  readonly reprice: (id: Quotation.QuotationId, version?: number) => Changed;
  /**
   * Sends a draft, with the customer's details as they are now. One with a
   * price below what staff may give waits for the `ApprovalGate`
   * (`sales.approval-pending`); one with no lines (`sales.no-lines`) or whose
   * last day has passed (`sales.quotation-expired`) is refused.
   */
  readonly send: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Accepts a sent quotation, until the end of its last day (`sales.quotation-expired`). */
  readonly accept: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Declines a sent quotation, with the customer's reason if they gave one. */
  readonly decline: (id: Quotation.QuotationId, reason?: string, version?: number) => Changed;
  /**
   * Expires the current company's sent quotations whose last day has passed,
   * and gives their ids. For a scheduled job: running it again, or twice at
   * once, expires each only once.
   */
  readonly expireDue: Effect.Effect<
    ReadonlyArray<Quotation.QuotationId>,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Makes a sent, declined or expired quotation a draft again, as its next
   * revision. It keeps its lines and prices; a last day that has passed is
   * set anew.
   */
  readonly revise: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Archives it: it changes no more until it is restored. */
  readonly archive: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Quotation.QuotationId, version?: number) => Changed;
}

/**
 * The {@link Quotations} service.
 *
 * @example
 * ```ts
 * import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
 *
 * console.log(Quotations.actions.action("send")); // "quotation:send"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Quotations extends Context.Service<Quotations, Service>()(
  "@effect-biz/sales/Quotations/Quotations",
) {}

const dependencies = Effect.all(
  {
    repository: Effect.service(QuotationRepository.QuotationRepository),
    drafts: Documents.make(Quotation.ENTITY),
    companies: Effect.service(Company.CompanyRepository),
    numbers: Effect.service(NumberSequence.NumberSequences),
    gate: Effect.service(ApprovalGate.ApprovalGate),
    settings: Effect.service(SalesSettings.SalesSettings),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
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

const serviceOf = ({
  repository,
  drafts,
  companies,
  numbers,
  gate,
  settings,
  unitOfWork,
  recorder,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const store = documents(Quotation.ENTITY, repository, recorder);

  const namedOf = QuotationEvent.payloadOf;

  /** Stores what is decided of a quotation that `load` reads, and records what happened. */
  const change = <E, R>(
    load: ReturnType<typeof store.load>,
    decide: (
      current: Quotation.Quotation,
      company: Company.Company,
    ) => Effect.Effect<Decided<Quotation.Quotation>, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* load;
        const company = yield* companies.get(current.companyId);
        return yield* Effect.flatMap(decide(current, company), (decided) =>
          store.save(current, decided),
        ).pipe(Tenancy.withCompany(current.companyId));
      }),
    );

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
      yield* authorize(verb, id);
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
    create: Effect.fn("Quotations.create")(function* (raw) {
      const input = yield* validated(Quotation.CreateInput, raw);
      yield* authorize("create", "*");
      if (input.discount !== undefined || Documents.setsPrice(input.lines ?? [])) {
        yield* authorize("override-price", "*");
      }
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
    get: Effect.fn("Quotations.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("Quotations.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* drafts.checkConditions(query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fn("Quotations.update")(function* (id, raw, version) {
      const { validUntil, terms, ...input } = yield* validated(Quotation.UpdateInput, raw);
      yield* authorize("update", id);
      if (input.discount !== undefined) yield* authorize("override-price", id);
      return yield* edit(store.load(id, version), "update", (current, company) =>
        Effect.map(drafts.updated(company, current, input), (next) => ({
          ...next,
          validUntil: validUntil ?? current.validUntil,
          terms: terms ?? current.terms,
        })),
      );
    }),
    addLine: Effect.fn("Quotations.addLine")(function* (id, raw, version) {
      const input = yield* validated(Line.LineInput, raw);
      yield* authorize("update", id);
      if (Documents.setsPrice([input])) yield* authorize("override-price", id);
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        drafts.withLines(company, current, [input]),
      );
    }),
    updateLine: Effect.fn("Quotations.updateLine")(function* (id, lineId, raw, version) {
      const input = yield* validated(Line.LineUpdate, raw);
      yield* authorize("update", id);
      if (input.unitPrice !== undefined) yield* authorize("override-price", id);
      return yield* edit(store.load(id, version), "update-line", (current, company) =>
        drafts.withLine(company, current, lineId, input),
      );
    }),
    removeLine: Effect.fn("Quotations.removeLine")(function* (id, lineId, version) {
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "remove-line", (current, company) =>
        drafts.withoutLine(company, current, lineId),
      );
    }),
    reprice: Effect.fn("Quotations.reprice")(function* (id, version) {
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "reprice", (current, company) =>
        Effect.flatMap(todayAt(company), (today) =>
          drafts.priced(company, current, undefined, today),
        ),
      );
    }),
    send: Effect.fn("Quotations.send")(function* (id, version) {
      yield* authorize("send", id);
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

          return decided(
            current,
            {
              ...parties,
              status: "sent",
              sent: yield* mark(),
              lines: Array.map(current.lines, Line.approved),
            },
            QuotationEvent.Sent,
          );
        }),
      );
    }),
    accept: Effect.fn("Quotations.accept")(function* (id, version) {
      yield* authorize("answer", id);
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
    decline: Effect.fn("Quotations.decline")(function* (id, raw, version) {
      const reason = yield* Effect.transposeOption(
        Option.map(Option.fromUndefinedOr(raw), (text) => validated(Line.Text, text)),
      );
      yield* authorize("answer", id);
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
      yield* authorize("expire", "*");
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
    revise: Effect.fn("Quotations.revise")(function* (id, version) {
      yield* authorize("update", id);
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
    archive: Effect.fn("Quotations.archive")(setArchived("archive")),
    restore: Effect.fn("Quotations.restore")(setArchived("restore")),
  };
};

/** The {@link Quotations} service's layer. */
export const layer: Layer.Layer<
  Quotations,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Quotations, Effect.map(dependencies, serviceOf));
