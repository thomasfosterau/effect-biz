/**
 * The requests for quotation service: asks several suppliers for a price,
 * keeps what they quote, compares it and orders from the winners.
 *
 * See {@link RequestsForQuotation} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as SupplierProducts from "../catalogue/SupplierProducts.js";
import type * as Company from "../Company.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as Quoting from "./internal/quoting.js";
import * as Requisitions from "./internal/requisitions.js";
import {
  authorizing,
  changer,
  documents,
  expecting,
  happened,
  todayAt,
  validated,
} from "../internal/service.js";
import { violation } from "./internal/service.js";
import * as Writing from "./internal/writing.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as RequestForQuotation from "./RequestForQuotation.js";
import * as RequestForQuotationEvent from "./RequestForQuotationEvent.js";
import * as RequestForQuotationRepository from "./RequestForQuotationRepository.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "send",
  "quote",
  "award",
  "close",
  "archive",
  "restore",
] as const;

/** What a caller may do with requests for quotation. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `RequestForQuotation::"<id>"` or
 * `RequestForQuotation::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"request-for-quotation", Verb> =
  Authorization.catalogue({
    resource: "request-for-quotation",
    entityType: RequestForQuotation.ENTITY,
    verbs,
  });

type Id = RequestForQuotation.RequestForQuotationId;

type Changed = Effect.Effect<
  RequestForQuotation.RequestForQuotation,
  PurchaseOrders.ChangeError,
  Parties.CallContext
>;

/** The requests for quotation service's shape. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Drafts a request of the current company's, for lines of approved
   * requisitions and others. A requisition's line is in one request, or on one
   * order, at a time (`purchasing.already-sourced`).
   */
  readonly create: (
    input: RequestForQuotation.CreateInput,
  ) => Effect.Effect<
    RequestForQuotation.RequestForQuotation,
    PurchaseOrders.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    RequestForQuotation.RequestForQuotation,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: RequestForQuotationRepository.RequestForQuotationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<RequestForQuotation.RequestForQuotation>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /** Changes what a draft says besides its lines. */
  readonly update: (id: Id, input: RequestForQuotation.UpdateInput, version?: number) => Changed;
  /** Adds a line to a draft that no requisition asks for. */
  readonly addLine: (id: Id, input: RequestForQuotation.LineInput, version?: number) => Changed;
  /** Removes a line of a draft; one that a requisition asks for may be ordered again. */
  readonly removeLine: (id: Id, lineId: RequestForQuotation.LineId, version?: number) => Changed;
  /** Says that a draft goes to its suppliers: the host sends it on `purchasing.rfq.sent`. */
  readonly send: (id: Id, version?: number) => Changed;
  /**
   * Enters what a supplier quoted, in place of what they quoted for the same
   * lines before. One that was not asked is refused (`purchasing.not-invited`).
   */
  readonly quote: (id: Id, input: RequestForQuotation.QuoteInput, version?: number) => Changed;
  /**
   * The quotes for each line, the best first: by what one costs with its share
   * of the freight, in the request's currency at today's rates; then by lead
   * time; then by whom the product is bought of first.
   */
  readonly compare: (
    id: Id,
  ) => Effect.Effect<
    ReadonlyArray<RequestForQuotation.Comparison>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Orders from the winners: one draft order for each supplier, currency and
   * destination, at the prices quoted. It takes `purchase-order:create` too.
   * With `shouldUpdateTerms`, the prices become the suppliers' terms, which
   * takes `supplier-product:create` and `:update`. A request that all of is
   * awarded is closed.
   *
   * Each order commits by itself. When one fails, those before it stay, and
   * calling again with the same lines orders the rest.
   */
  readonly award: (
    id: Id,
    input: RequestForQuotation.AwardInput,
  ) => Effect.Effect<
    ReadonlyArray<PurchaseOrder.PurchaseOrder>,
    PurchaseOrders.ChangeError,
    Parties.CallContext
  >;
  /** Closes a request; what a requisition asked for and nobody won may be ordered again. */
  readonly close: (id: Id, reason?: string, version?: number) => Changed;
  /** Archives a request that is closed: it changes no more until it is restored. */
  readonly archive: (id: Id, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Id, version?: number) => Changed;
}

/**
 * The {@link RequestsForQuotation} service.
 *
 * @example
 * ```ts
 * import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
 *
 * console.log(RequestsForQuotation.actions.action("award")); // "request-for-quotation:award"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class RequestsForQuotation extends Context.Service<RequestsForQuotation, Service>()(
  "@effect-biz/purchasing/RequestsForQuotation/RequestsForQuotation",
) {}

const dependencies = Effect.all(
  {
    repository: RequestForQuotationRepository.RequestForQuotationRepository,
    changing: Writing.changing,
    writing: Writing.makeWriting,
    numbers: Effect.service(NumberSequence.NumberSequences),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    terms: Effect.service(SupplierProducts.SupplierProducts),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const inState = (
  request: RequestForQuotation.RequestForQuotation,
  allowed: ReadonlyArray<RequestForQuotation.Status>,
  command: string,
) => expecting(RequestForQuotation.ENTITY, request, allowed, command);

/** What some requisitions all say; `None` when they differ. */
const shared = (said: ReadonlyArray<Option.Option<string>>): Option.Option<string> =>
  Option.flatMap(Arr.head(said), (first) =>
    Arr.every(said, (each) => Eq.equals(each, first)) ? first : Option.none(),
  );

/** Whether two lines won are for one thing. */
const isSameThing = (left: Quoting.Won, right: Quoting.Won) =>
  Eq.equals(left.line.variantId, right.line.variantId);

const linksOf = (lines: ReadonlyArray<RequestForQuotation.RfqLine>) =>
  Arr.flatMap(lines, ({ requisition }) => Option.toArray(requisition));

const serviceOf = ({
  repository,
  changing: { recorder, requisitionStore, companies, unitOfWork, link },
  writing: { drafting, open, registry },
  numbers,
  rates,
  terms,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const authorizeRequisition = authorizing(authorizer, PurchaseRequisitions.actions);
  const authorizeOrder = authorizing(authorizer, PurchaseOrders.actions);
  const store = documents(RequestForQuotation.ENTITY, repository, recorder);
  const change = changer(store, companies, unitOfWork);

  const release = (lines: ReadonlyArray<RequestForQuotation.RfqLine>) =>
    link(linksOf(lines), { rfqId: Option.none() });

  const suppliersIn = Effect.fnUntraced(function* (
    company: Company.Company,
    ids: ReadonlyArray<RequestForQuotation.SupplierQuote["supplierId"]>,
  ) {
    const found = yield* Effect.forEach(ids, (id) => drafting.supplierOf(company, id), {
      concurrency: 1,
    });
    return Arr.dedupe(Arr.map(found, ({ id }) => id));
  });

  /** New lines that no requisition asks for. */
  const linesOf = Effect.fnUntraced(function* (
    inputs: ReadonlyArray<RequestForQuotation.LineInput>,
  ) {
    const catalogue = yield* drafting.catalogueOf(
      Arr.flatMap(inputs, ({ variantId }) => (variantId === undefined ? [] : [variantId])),
    );
    return yield* Effect.forEach(
      inputs,
      ({ variantId, description = "", quantity, deliverTo }) =>
        Effect.gen(function* () {
          const name =
            variantId === undefined
              ? description
              : (yield* Effect.fromResult(drafting.purchasable(catalogue, variantId))).name;
          return {
            id: yield* drafting.generate(RequestForQuotation.LineId),
            variantId: Option.fromUndefinedOr(variantId),
            description: name,
            quantity,
            deliverTo: yield* Effect.transposeOption(
              Option.map(Option.fromUndefinedOr(deliverTo), drafting.destination),
            ),
            requisition: Option.none(),
            sales: Option.none(),
            award: Option.none(),
          } satisfies RequestForQuotation.RfqLine;
        }),
      { concurrency: 1 },
    );
  });

  /** Lines for those of a requisition. */
  const linesFor = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    { id, lineIds }: NonNullable<RequestForQuotation.CreateInput["requisitions"]>[number],
  ) {
    yield* authorizeRequisition("read", id);
    const requisition = yield* requisitionStore.load(id);
    yield* expecting(PurchaseRequisition.ENTITY, requisition, ["approved"], "quote");
    if (requisition.companyId !== companyId) {
      return yield* violation("other-company", "The requisition is another company's", {
        requisitionId: id,
      });
    }
    const lines = yield* Requisitions.looseLines(requisition, lineIds);
    return yield* Effect.forEach(
      lines,
      (line) =>
        Effect.map(
          drafting.generate(RequestForQuotation.LineId),
          (rfqLineId): RequestForQuotation.RfqLine => ({
            id: rfqLineId,
            variantId: line.variantId,
            description: line.description,
            quantity: line.quantity,
            deliverTo: Option.orElse(line.deliverTo, () => requisition.deliverTo),
            requisition: Option.some({ requisitionId: id, lineId: line.id }),
            sales: line.sales,
            award: Option.none(),
          }),
        ),
      { concurrency: 1 },
    );
  });

  /** Keeps what a winner quoted as their terms. */
  const keepTerms = Effect.fnUntraced(function* (
    { line, quote }: Quoting.Won,
    today: CalendarDate.CalendarDate,
  ) {
    if (Option.isNone(line.variantId)) return;
    const variantId = line.variantId.value;
    const { supplierId, minimumQuantity, leadTimeDays, validUntil } = quote;
    const price = {
      price: quote.unitPrice,
      ...(Option.isSome(minimumQuantity) && { minimumQuantity: minimumQuantity.value }),
      validity: { from: today, ...(Option.isSome(validUntil) && { until: validUntil.value }) },
    };
    const lead = Option.isSome(leadTimeDays) ? { leadTimeDays: leadTimeDays.value } : {};
    const known = Arr.findFirst(
      yield* drafting.termsFor(variantId, supplierId),
      ({ unit }) => unit === line.quantity.unit,
    );
    yield* Option.match(known, {
      onNone: () =>
        terms.create({
          supplierId,
          variantId,
          unit: line.quantity.unit,
          prices: [price],
          ...lead,
        }),
      onSome: ({ id, prices }) =>
        terms.update(id, {
          // The last of those that hold wins.
          prices: [...prices, price],
          ...(Option.isSome(leadTimeDays) && { leadTimeDays }),
        }),
    });
  });

  /** What of the lines asked for is still to be ordered. */
  const remaining = Effect.fnUntraced(function* (
    id: Id,
    wanted: Pick<RequestForQuotation.AwardInput, "lines">,
  ) {
    const current = yield* store.load(id);
    const company = yield* companies.get(current.companyId);
    const today = yield* todayAt(company);
    const won = yield* Effect.fromResult(Quoting.winnersOf(current, wanted, today));
    // One that all of is awarded is closed: asking for the same again is no error.
    if (Arr.isReadonlyArrayNonEmpty(won)) yield* inState(current, ["sent"], "award");
    return { current, company, today, won };
  });

  /** Drafts one order for what was won, and says so on the request. */
  const orderFor = Effect.fnUntraced(function* (
    id: Id,
    {
      lines: wanted,
      shouldUpdateTerms = false,
    }: Pick<RequestForQuotation.AwardInput, "lines" | "shouldUpdateTerms">,
  ) {
    const orderId = yield* drafting.generate(PurchaseOrder.PurchaseOrderId);
    return yield* UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const { current, company, today, won } = yield* remaining(id, { lines: wanted });
        if (!Arr.isReadonlyArrayNonEmpty(won)) return Option.none();
        const { line, quote } = Arr.headNonEmpty(won);
        const lines = Arr.map(won, (each) => each.line);
        const asked = yield* Effect.forEach(
          Arr.dedupe(Arr.map(linksOf(lines), ({ requisitionId }) => requisitionId)),
          (requisitionId) => requisitionStore.load(requisitionId),
          { concurrency: 1 },
        );
        const { supplierId } = quote;
        return yield* Effect.gen(function* () {
          const order = yield* open(company, orderId, {
            supplierId,
            rfqId: id,
            input: {
              currency: quote.unitPrice.currency,
              ...(Option.isSome(line.deliverTo) && { deliverTo: line.deliverTo.value }),
              ...Writing.chargedTo({
                department: shared(Arr.map(asked, ({ department }) => department)),
                costCentre: shared(Arr.map(asked, ({ costCentre }) => costCentre)),
              }),
            },
            wanted: Arr.map(won, (each) =>
              Quoting.wantedOfQuote(
                each,
                Option.map(each.quote.leadTimeDays, (days) => CalendarDate.addDays(today, days)),
              ),
            ),
          });
          const awarded = Arr.map(current.lines, (each) =>
            Option.match(
              Arr.findFirst(won, (one) => one.line.id === each.id),
              {
                onNone: () => each,
                onSome: (one) => ({
                  ...each,
                  award: Option.some({ quoteId: one.quote.id, supplierId, orderId }),
                }),
              },
            ),
          );
          const isOver =
            current.status !== "closed" && Arr.every(awarded, ({ award }) => Option.isSome(award));
          const { next } = Quoting.changedRequest(
            current,
            {
              lines: awarded,
              ...(isOver && {
                status: "closed" as const,
                closed: Option.some({ ...(yield* Audit.stamp), reason: Option.none() }),
              }),
            },
            RequestForQuotationEvent.Updated,
          );
          const about = RequestForQuotationEvent.payloadOf(next);
          yield* store.save(current, {
            next,
            events: [
              happened(RequestForQuotationEvent.Awarded, {
                ...about,
                supplierId,
                orderId,
                lineIds: Arr.map(lines, (each) => each.id),
              }),
              ...(isOver ? [happened(RequestForQuotationEvent.Closed, about)] : []),
            ],
          });
          if (shouldUpdateTerms) {
            yield* Effect.forEach(
              Arr.dedupeWith(won, isSameThing),
              (each) => keepTerms(each, today),
              {
                concurrency: 1,
                discard: true,
              },
            );
          }
          return Option.some(order);
        }).pipe(Tenancy.withCompany(company.id));
      }),
    );
  });

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: Id, version?: number) {
      yield* authorize(verb, id);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["closed"], verb);
          const stored = yield* repository[verb](id, current.audit.version);
          const event =
            verb === "archive"
              ? RequestForQuotationEvent.Archived
              : RequestForQuotationEvent.Restored;
          yield* store
            .record(stored, [happened(event, RequestForQuotationEvent.payloadOf(stored))])
            .pipe(Tenancy.withCompany(stored.companyId));
          return stored;
        }),
      );
    });

  return {
    create: Effect.fn("RequestsForQuotation.create")(function* (raw) {
      const input = yield* validated(RequestForQuotation.CreateInput, raw);
      yield* authorize("create", "*");
      const id = yield* drafting.generate(RequestForQuotation.RequestForQuotationId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const asked = yield* Effect.forEach(
            Arr.dedupeWith(input.requisitions ?? [], (left, right) => left.id === right.id),
            (each) => linesFor(companyId, each),
            { concurrency: 1 },
          );
          const lines = [...Arr.flatten(asked), ...(yield* linesOf(input.lines ?? []))];
          const next = new RequestForQuotation.RequestForQuotation({
            id,
            companyId,
            number: yield* numbers.next(companyId, RequestForQuotation.documentType),
            currency: input.currency ?? company.baseCurrency,
            deadline: Option.fromUndefinedOr(input.deadline),
            note: Option.fromUndefinedOr(input.note),
            lines,
            supplierIds: yield* suppliersIn(company, input.supplierIds ?? []),
            quotes: [],
            status: "draft",
            sent: Option.none(),
            closed: Option.none(),
            extensions: yield* registry.validate(
              RequestForQuotation.ENTITY,
              input.extensions ?? {},
            ),
            audit: yield* Audit.created,
          });
          yield* link(linksOf(lines), { rfqId: Option.some(id) });
          return yield* store.insert({
            next,
            events: [
              happened(RequestForQuotationEvent.Created, RequestForQuotationEvent.payloadOf(next)),
            ],
          });
        }),
      );
    }),
    get: Effect.fn("RequestsForQuotation.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("RequestsForQuotation.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(RequestForQuotation.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fn("RequestsForQuotation.update")(function* (id, raw, version) {
      const { supplierIds, extensions, ...rest } = yield* validated(
        RequestForQuotation.UpdateInput,
        raw,
      );
      yield* authorize("update", id);
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "update");
          const given = yield* registry.validate(RequestForQuotation.ENTITY, extensions ?? {});
          return Quoting.changedRequest(
            current,
            {
              ...rest,
              extensions: { ...current.extensions, ...given },
              ...(supplierIds !== undefined && {
                supplierIds: yield* suppliersIn(company, supplierIds),
              }),
            },
            RequestForQuotationEvent.Updated,
          );
        }),
      );
    }),
    addLine: Effect.fn("RequestsForQuotation.addLine")(function* (id, raw, version) {
      const input = yield* validated(RequestForQuotation.LineInput, raw);
      yield* authorize("update", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "add-line");
          const lines = [...current.lines, ...(yield* linesOf([input]))];
          return Quoting.changedRequest(current, { lines }, RequestForQuotationEvent.Updated);
        }),
      );
    }),
    removeLine: Effect.fn("RequestsForQuotation.removeLine")(function* (id, lineId, version) {
      yield* authorize("update", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "remove-line");
          const line = yield* Effect.fromResult(Quoting.lineOf(current, lineId));
          yield* release([line]);
          const lines = Arr.filter(current.lines, (each) => each.id !== lineId);
          return Quoting.changedRequest(current, { lines }, RequestForQuotationEvent.Updated);
        }),
      );
    }),
    send: Effect.fn("RequestsForQuotation.send")(function* (id, version) {
      yield* authorize("send", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "send");
          if (!Arr.isReadonlyArrayNonEmpty(current.lines)) {
            return yield* violation("no-lines", "There is nothing on it");
          }
          if (!Arr.isReadonlyArrayNonEmpty(current.supplierIds)) {
            return yield* violation("no-supplier", "Say whom to ask");
          }
          const sent = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
          const { next } = Quoting.changedRequest(
            current,
            { status: "sent", sent },
            RequestForQuotationEvent.Updated,
          );
          return {
            next,
            events: [
              happened(RequestForQuotationEvent.Sent, {
                ...RequestForQuotationEvent.payloadOf(next),
                supplierIds: next.supplierIds,
              }),
            ],
          };
        }),
      );
    }),
    quote: Effect.fn("RequestsForQuotation.quote")(function* (id, raw, version) {
      const input = yield* validated(RequestForQuotation.QuoteInput, raw);
      yield* authorize("quote", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["sent"], "quote");
          const supplierId = yield* drafting.survivor(input.supplierId);
          const entered = yield* Audit.stamp;
          const quotes = yield* Effect.forEach(
            input.lines,
            (each) =>
              Effect.map(
                drafting.generate(RequestForQuotation.SupplierQuoteId),
                (quoteId): RequestForQuotation.SupplierQuote => ({
                  id: quoteId,
                  supplierId,
                  lineId: each.lineId,
                  unitPrice: each.unitPrice,
                  minimumQuantity: Option.fromUndefinedOr(each.minimumQuantity),
                  leadTimeDays: Option.fromUndefinedOr(each.leadTimeDays),
                  freight: Option.fromUndefinedOr(each.freight),
                  validUntil: Option.fromUndefinedOr(each.validUntil),
                  note: Option.fromUndefinedOr(each.note),
                  entered,
                }),
              ),
            { concurrency: 1 },
          );
          return Arr.isReadonlyArrayNonEmpty(quotes)
            ? yield* Effect.fromResult(Quoting.quoted(current, quotes))
            : { next: current, events: [] };
        }),
      );
    }),
    compare: Effect.fn("RequestsForQuotation.compare")(function* (id) {
      yield* authorize("read", id);
      const current = yield* repository.get(id);
      const on = yield* todayAt(yield* companies.get(current.companyId));
      const known = yield* Effect.forEach(
        Arr.dedupe(Arr.map(current.quotes, ({ unitPrice }) => unitPrice.currency)),
        (from) => rates.rate({ from, to: current.currency, on }),
        { concurrency: 1 },
      );
      return yield* Effect.forEach(
        current.lines,
        Effect.fnUntraced(function* (line) {
          const suppliers = Option.isSome(line.variantId)
            ? yield* drafting.termsFor(line.variantId.value)
            : [];
          const quotes = yield* Effect.fromResult(
            Quoting.ranked(current, line, {
              on,
              rates: known,
              suppliers: Arr.map(suppliers, ({ supplierId }) => supplierId),
            }),
          );
          return { lineId: line.id, quotes };
        }),
        { concurrency: 1 },
      );
    }),
    award: Effect.fn("RequestsForQuotation.award")(function* (id, raw) {
      const input = yield* validated(RequestForQuotation.AwardInput, raw);
      yield* authorize("award", id);
      yield* authorizeOrder("create", "*");
      const { won } = yield* remaining(id, input);
      // One transaction for each: a company's numbers are taken one at a time.
      const orders = yield* Effect.forEach(
        Quoting.byOrder(won),
        (group) =>
          orderFor(id, {
            ...input,
            lines: Arr.map(group, ({ line, quote }) => ({ lineId: line.id, quoteId: quote.id })),
          }),
        { concurrency: 1 },
      );
      return Arr.getSomes(orders);
    }),
    close: Effect.fn("RequestsForQuotation.close")(function* (id, raw, version) {
      const reason = raw === undefined ? undefined : yield* validated(Document.Text, raw);
      yield* authorize("close", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "sent"], "close");
          yield* release(Arr.filter(current.lines, ({ award }) => Option.isNone(award)));
          const closed = Option.some({
            ...(yield* Audit.stamp),
            reason: Option.fromUndefinedOr(reason),
          });
          return Quoting.changedRequest(
            current,
            { status: "closed", closed },
            RequestForQuotationEvent.Closed,
          );
        }),
      );
    }),
    archive: Effect.fn("RequestsForQuotation.archive")(setArchived("archive")),
    restore: Effect.fn("RequestsForQuotation.restore")(setArchived("restore")),
  };
};

/** The {@link RequestsForQuotation} service's layer. */
export const layer: Layer.Layer<
  RequestsForQuotation,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(RequestsForQuotation, Effect.map(dependencies, serviceOf));
