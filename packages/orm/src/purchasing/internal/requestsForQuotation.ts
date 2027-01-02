/** What `RequestsForQuotation` does, over the stores. */

import { PurchasingStores } from "./stores.js";
import * as Writing from "./writing.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import {
  changer,
  documents,
  expecting,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import {
  Quoting,
  Requisitions,
  violation,
} from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as RequestForQuotationEvent from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationEvent";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    repository: PurchasingStores.from("requests"),
    changing: Writing.changing,
    writing: Writing.makeWriting,
    numbers: Effect.service(NumberSequence.NumberSequences),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    terms: Effect.service(SupplierProducts.SupplierProducts),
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
  Option.flatMap(Array.head(said), (first) =>
    Array.every(said, (each) => Equal.equals(each, first)) ? first : Option.none(),
  );

/** Whether two lines won are for one thing. */
const isSameThing = (left: Quoting.Won, right: Quoting.Won) =>
  Equal.equals(left.line.variantId, right.line.variantId);

const linksOf = (lines: ReadonlyArray<RequestForQuotation.RfqLine>) =>
  Array.flatMap(lines, ({ requisition }) => Option.toArray(requisition));

const serviceOf = ({
  repository,
  changing: { recorder, requisitionStore, companies, unitOfWork, link },
  writing: { drafting, open, registry },
  numbers,
  rates,
  terms,
}: Effect.Success<typeof dependencies>): RequestsForQuotation.Implementation => {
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

    return Array.dedupe(Array.map(found, ({ id }) => id));
  });

  /** New lines that no requisition asks for. */
  const linesOf = Effect.fnUntraced(function* (
    inputs: ReadonlyArray<RequestForQuotation.LineInput>,
  ) {
    const catalogue = yield* drafting.catalogueOf(
      Array.flatMap(inputs, ({ variantId }) => (variantId === undefined ? [] : [variantId])),
    );
    return yield* Effect.forEach(
      inputs,
      ({ variantId, description = "", quantity, deliverTo, dimensions = DimensionSet.empty }) =>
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
            dimensions,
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
            dimensions: line.dimensions,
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
    const known = Array.findFirst(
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
    id: RequestForQuotation.RequestForQuotationId,
    wanted: Pick<RequestForQuotation.AwardInput, "lines">,
  ) {
    const current = yield* store.load(id);
    const company = yield* companies.get(current.companyId);
    const today = yield* todayAt(company);
    const won = yield* Effect.fromResult(Quoting.winnersOf(current, wanted, today));
    // One that all of is awarded is closed: asking for the same again is no error.
    if (Array.isReadonlyArrayNonEmpty(won)) yield* inState(current, ["sent"], "award");

    return { current, company, today, won };
  });

  /** Drafts one order for what was won, and says so on the request. */
  const orderFor = Effect.fnUntraced(function* (
    id: RequestForQuotation.RequestForQuotationId,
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
        if (!Array.isReadonlyArrayNonEmpty(won)) return Option.none();
        const { line, quote } = Array.headNonEmpty(won);
        const lines = Array.map(won, (each) => each.line);
        const asked = yield* Effect.forEach(
          Array.dedupe(Array.map(linksOf(lines), ({ requisitionId }) => requisitionId)),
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
                department: shared(Array.map(asked, ({ department }) => department)),
                costCentre: shared(Array.map(asked, ({ costCentre }) => costCentre)),
              }),
            },
            wanted: Array.map(won, (each) =>
              Quoting.wantedOfQuote(
                each,
                Option.map(each.quote.leadTimeDays, (days) => CalendarDate.addDays(today, days)),
              ),
            ),
          });
          const awarded = Array.map(current.lines, (each) =>
            Option.match(
              Array.findFirst(won, (one) => one.line.id === each.id),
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
            current.status !== "closed" &&
            Array.every(awarded, ({ award }) => Option.isSome(award));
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
                lineIds: Array.map(lines, (each) => each.id),
              }),
              ...(isOver ? [happened(RequestForQuotationEvent.Closed, about)] : []),
            ],
          });
          if (shouldUpdateTerms) {
            yield* Effect.forEach(
              Array.dedupeWith(won, isSameThing),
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
    Effect.fnUntraced(function* (id: RequestForQuotation.RequestForQuotationId, version?: number) {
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
    create: Effect.fnUntraced(function* (input) {
      const id = yield* drafting.generate(RequestForQuotation.RequestForQuotationId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const asked = yield* Effect.forEach(
            Array.dedupeWith(input.requisitions ?? [], (left, right) => left.id === right.id),
            (each) => linesFor(companyId, each),
            { concurrency: 1 },
          );
          const lines = [...Array.flatten(asked), ...(yield* linesOf(input.lines ?? []))];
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
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(RequestForQuotation.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { supplierIds, extensions, ...rest }, version) {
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
    addLine: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "add-line");
          const lines = [...current.lines, ...(yield* linesOf([input]))];

          return Quoting.changedRequest(current, { lines }, RequestForQuotationEvent.Updated);
        }),
      );
    }),
    removeLine: Effect.fnUntraced(function* (id, lineId, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "remove-line");
          const line = yield* Effect.fromResult(Quoting.requestLineOf(current, lineId));
          yield* release([line]);

          const lines = Array.filter(current.lines, (each) => each.id !== lineId);
          return Quoting.changedRequest(current, { lines }, RequestForQuotationEvent.Updated);
        }),
      );
    }),
    send: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "send");
          if (!Array.isReadonlyArrayNonEmpty(current.lines)) {
            return yield* violation("no-lines", "There is nothing on it");
          }
          if (!Array.isReadonlyArrayNonEmpty(current.supplierIds)) {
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
    quote: Effect.fnUntraced(function* (id, input, version) {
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

          return Array.isReadonlyArrayNonEmpty(quotes)
            ? yield* Effect.fromResult(Quoting.quoted(current, quotes))
            : { next: current, events: [] };
        }),
      );
    }),
    compare: Effect.fnUntraced(function* (id) {
      const current = yield* repository.get(id);
      const on = yield* todayAt(yield* companies.get(current.companyId));
      const known = yield* Effect.forEach(
        Array.dedupe(Array.map(current.quotes, ({ unitPrice }) => unitPrice.currency)),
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
              suppliers: Array.map(suppliers, ({ supplierId }) => supplierId),
            }),
          );

          return { lineId: line.id, quotes };
        }),
        { concurrency: 1 },
      );
    }),
    award: Effect.fnUntraced(function* (id, input) {
      const { won } = yield* remaining(id, input);
      // One transaction for each: a company's numbers are taken one at a time.
      const orders = yield* Effect.forEach(
        Quoting.byOrder(won),
        (group) =>
          orderFor(id, {
            ...input,
            lines: Array.map(group, ({ line, quote }) => ({ lineId: line.id, quoteId: quote.id })),
          }),
        { concurrency: 1 },
      );

      return Array.getSomes(orders);
    }),
    close: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "sent"], "close");
          yield* release(Array.filter(current.lines, ({ award }) => Option.isNone(award)));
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
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What `RequestsForQuotation` calls. */
export const requestsForQuotation = Effect.map(dependencies, serviceOf);
