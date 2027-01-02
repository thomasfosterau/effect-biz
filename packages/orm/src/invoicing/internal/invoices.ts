/** What `Invoices` does, over its store. */

import { partiesAs } from "../../party/internal/reading.js";
import { invoicingLookUp } from "./lookUp.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
import type * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import { Rules } from "@thomasfosterau/effect-biz/invoicing/ProviderInternal";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import {
  changer,
  documents,
  expecting,
  fieldsOf,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Conversion from "@thomasfosterau/effect-biz/tax/Conversion";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { aboutParty, settling } from "../../internal/settling.js";
import { archiving } from "./archiving.js";
import { invoiceStore, unraised } from "./stores.js";
import { makeWorkings } from "./workings.js";

const dependencies = Effect.all(
  {
    repository: invoiceStore,
    workings: makeWorkings,
    recorder: EventRecorder.EventRecorder,
    companies: Company.CompanyRepository,
    unitOfWork: UnitOfWork.UnitOfWork,
    numbers: NumberSequence.NumberSequences,
    registry: Extension.ExtensionRegistry,
    rates: ExchangeRate.ExchangeRates,
    parties: Parties.Parties,
    partyRows: partiesAs(invoicingLookUp),
    postings: InvoicePostings.InvoicePostings,
    settle: settling,
  },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

const inState = (
  invoice: Invoice.Invoice,
  allowed: ReadonlyArray<Invoice.Status>,
  command: string,
) => expecting(Invoice.ENTITY, invoice, allowed, command);

const serviceOf = ({
  repository,
  workings,
  recorder,
  companies,
  unitOfWork,
  numbers,
  registry,
  rates,
  parties,
  partyRows,
  postings,
  settle,
}: Effect.Success<typeof dependencies>): Invoices.Implementation => {
  const store = documents(Invoice.ENTITY, repository, recorder);
  const change = changer(store, companies, unitOfWork);

  /** The customer as they are now, read as the caller. */
  const snapshotOf = ({ id: companyId, country }: Company.Company, customerId: Party.PartyId) =>
    parties.snapshot(customerId, { purpose: "billing", companyId, from: country });

  const setArchived = archiving({
    entity: Invoice.ENTITY,
    repository,
    store,
    unitOfWork,
    eventOf: (verb, stored) =>
      happened(
        verb === "archive" ? InvoiceEvent.Archived : InvoiceEvent.Restored,
        InvoiceEvent.payloadOf(stored),
      ),
    restorable: Rules.restorable,
  });

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* workings.generate(Invoice.InvoiceId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          yield* unraised(repository, input);
          const company = yield* companies.get(companyId);
          const customer = yield* partyRows.get(input.customerId);
          if (Audit.isArchived(customer)) {
            return yield* Rules.violation("customer-archived", "Nothing new is billed to them", {
              customerId: customer.id,
            });
          }
          const profile = yield* workings.profileOf(company, customer.id);
          const currency =
            input.currency ??
            Option.getOrElse(
              Option.flatMap(profile, (each) => each.currency),
              () => company.baseCurrency,
            );
          const header = {
            customerId: customer.id,
            currency,
            isTaxInclusive: input.isTaxInclusive ?? false,
            paymentTerms: Option.orElse(given(input.paymentTerms), () =>
              Option.flatMap(profile, (each) => each.paymentTerms),
            ),
            lines: yield* workings.linesOf(company, currency, input.lines ?? []),
          };

          return yield* store.insert(
            Rules.drafted(
              Rules.derived({
                ...header,
                ...(yield* workings.preview(company, header, yield* todayAt(company))),
                id,
                companyId,
                number: Option.none(),
                billTo: yield* snapshotOf(company, customer.id),
                issuer: Option.none(),
                requestKey: given(input.requestKey),
                customerReference: given(input.customerReference),
                note: given(input.note),
                base: Option.none(),
                credited: Option.none(),
                paidOn: Option.none(),
                issued: Option.none(),
                voided: Option.none(),
                extensions: yield* registry.validate(Invoice.ENTITY, input.extensions ?? {}),
                audit: yield* Audit.created,
              }),
            ),
          );
        }),
      );
    }),
    get: (id) => repository.get(id),
    posting: (id) => Effect.flatMap(repository.get(id), postings.postingOf),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Invoice.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { lines, extensions, ...header }, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "update");
          const added = yield* registry.validate(Invoice.ENTITY, extensions ?? {});
          const changes = {
            ...header,
            ...(lines !== undefined && {
              lines: yield* workings.linesOf(company, current.currency, lines),
            }),
            extensions: { ...current.extensions, ...added },
          };
          const { customerId, currency, isTaxInclusive, paymentTerms } = current;
          const next = {
            customerId,
            currency,
            isTaxInclusive,
            paymentTerms,
            lines: current.lines,
            ...changes,
          };
          const preview = yield* workings.preview(company, next, yield* todayAt(company));
          const billTo = yield* snapshotOf(company, customerId);

          return Rules.updated(current, { ...changes, ...preview, billTo });
        }),
      );
    }),
    issue: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "issue");
          if (!Array.isReadonlyArrayNonEmpty(current.lines)) {
            return yield* Rules.violation("no-lines", "There is nothing on it");
          }
          const date = input.date ?? (yield* todayAt(company));
          const settled = yield* workings.settle(company, current, date);
          const rate = yield* rates.rate({
            from: current.currency,
            to: company.baseCurrency,
            on: date,
          });
          const base = yield* Effect.fromResult(
            Conversion.convert(settled.tax, rate, company.rounding.mode),
          );
          const lines = yield* settle(
            {
              companyId: company.id,
              documentType: Invoice.documentType,
              on: date,
              sources: { party: aboutParty(Option.some(current.customerId)) },
            },
            current.lines,
            (line, dimensions) => new Document.Line({ ...fieldsOf(line), dimensions }),
          );
          yield* postings.check({
            documentType: Invoice.ENTITY,
            id,
            companyId: company.id,
            accountCategory: settled.accountCategory,
            lines,
            tax: settled.tax,
            base,
          });
          const billTo = yield* snapshotOf(company, current.customerId);

          return Rules.issued(current, company, {
            ...settled,
            lines,
            base,
            billTo,
            number: yield* numbers.next(company.id, Invoice.documentType),
            issued: { ...(yield* Audit.stamp), reason: Option.none() },
          });
        }),
      );
    }),
    void: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["issued"], "void");
          return yield* Effect.fromResult(
            Rules.voided(
              current,
              { ...(yield* Audit.stamp), reason: given(input.reason) },
              { given: given(input.on), today: yield* todayAt(company) },
            ),
          );
        }),
      );
    }),
    recordPaid: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.as(inState(current, ["issued"], "record-paid"), Rules.paid(current, input)),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What `Invoices` calls. */
export const invoices = Effect.map(dependencies, serviceOf);
