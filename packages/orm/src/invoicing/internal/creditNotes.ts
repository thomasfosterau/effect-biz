/** What `CreditNotes` does, over its store and that of the invoices. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as CreditNoteEvent from "@thomasfosterau/effect-biz/invoicing/CreditNoteEvent";
import type * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
import { CreditRules, Rules } from "@thomasfosterau/effect-biz/invoicing/ProviderInternal";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import {
  changer,
  documents,
  everyPage,
  expecting,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { archiving } from "./archiving.js";
import { creditNoteStore, invoiceStore, unraised } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: creditNoteStore,
    invoices: invoiceStore,
    recorder: EventRecorder.EventRecorder,
    companies: Company.CompanyRepository,
    unitOfWork: UnitOfWork.UnitOfWork,
    numbers: NumberSequence.NumberSequences,
    registry: Extension.ExtensionRegistry,
    ids: Id.IdGenerator,
    postings: InvoicePostings.InvoicePostings,
  },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

const serviceOf = ({
  repository,
  invoices,
  recorder,
  companies,
  unitOfWork,
  numbers,
  registry,
  ids,
  postings,
}: Effect.Success<typeof dependencies>): CreditNotes.Implementation => {
  const store = documents(CreditNote.ENTITY, repository, recorder);
  const invoiceDocuments = documents(Invoice.ENTITY, invoices, recorder);
  const change = changer(store, companies, unitOfWork);

  const setArchived = archiving({
    entity: CreditNote.ENTITY,
    repository,
    store,
    unitOfWork,
    eventOf: (verb, stored) =>
      happened(
        verb === "archive" ? CreditNoteEvent.Archived : CreditNoteEvent.Restored,
        CreditNoteEvent.payloadOf(stored),
      ),
  });

  /** The credit notes of an invoice that are issued. */
  const issuedFor = (invoiceId: Invoice.InvoiceId) =>
    everyPage((page) => repository.find({ eq: { invoiceId, status: "issued" } }, page)).pipe(
      Effect.catchTag("ValidationError", Effect.die),
    );

  /** An invoice that is issued, with what may still be credited of it. */
  const creditable = Effect.fnUntraced(function* (
    invoiceId: Invoice.InvoiceId,
    { rounding }: Company.Company,
  ) {
    const invoice = yield* invoices.get(invoiceId);
    yield* expecting(Invoice.ENTITY, invoice, ["issued"], "credit");

    return {
      invoice,
      // An invoice that is issued has its tax and its base amounts.
      document: yield* Effect.orDie(Effect.fromOption(CreditRules.documentOf(invoice))),
      earlier: yield* issuedFor(invoiceId),
      mode: rounding.mode,
    };
  });

  /** What a draft for some lines comes to today. */
  const preview = Effect.fnUntraced(function* (
    from: Effect.Success<ReturnType<typeof creditable>>,
    lines: CreditNote.CreditNote["lines"],
    company: Company.Company,
  ) {
    const asked = { given: Option.none(), today: yield* todayAt(company) };
    const date = yield* Effect.fromResult(CreditRules.creditedOn(from.invoice, asked));
    const settled = yield* Effect.fromResult(CreditRules.settle(from, lines));

    return { ...settled, date };
  });

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* Effect.provideService(
        Id.generate(CreditNote.CreditNoteId),
        Id.IdGenerator,
        ids,
      );
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          yield* unraised(repository, input);
          const { companyId } = yield* invoices.get(input.invoiceId);
          const company = yield* companies.get(companyId);
          const from = yield* creditable(input.invoiceId, company);
          const { invoice } = from;
          const lines = yield* Effect.fromResult(CreditRules.linesOf(from, given(input.lines)));
          const { customerId, billTo, accountCategory, currency, isTaxInclusive } = invoice;

          return yield* store
            .insert(
              CreditRules.creditDrafted(
                CreditRules.creditNoteOf({
                  ...(yield* preview(from, lines, company)),
                  id,
                  companyId,
                  number: Option.none(),
                  invoiceId: invoice.id,
                  // An invoice that is issued has its number.
                  invoiceNumber: yield* Effect.orDie(Effect.fromOption(invoice.number)),
                  customerId,
                  billTo,
                  accountCategory,
                  issuer: Option.none(),
                  requestKey: given(input.requestKey),
                  reason: given(input.reason),
                  note: given(input.note),
                  currency,
                  isTaxInclusive,
                  issued: Option.none(),
                  voided: Option.none(),
                  extensions: yield* registry.validate(CreditNote.ENTITY, input.extensions ?? {}),
                  audit: yield* Audit.created,
                }),
              ),
            )
            .pipe(Tenancy.withCompany(companyId));
        }),
      );
    }),
    get: (id) => repository.get(id),
    posting: (id) => Effect.flatMap(repository.get(id), postings.postingOf),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(CreditNote.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { lines, extensions, ...header }, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* expecting(CreditNote.ENTITY, current, ["draft"], "update");
          const from = yield* creditable(current.invoiceId, company);
          const next =
            lines === undefined
              ? current.lines
              : yield* Effect.fromResult(CreditRules.linesOf(from, Option.some(lines)));
          const added = yield* registry.validate(CreditNote.ENTITY, extensions ?? {});

          return CreditRules.creditUpdated(current, {
            ...header,
            ...(yield* preview(from, next, company)),
            extensions: { ...current.extensions, ...added },
          });
        }),
      );
    }),
    issue: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* expecting(CreditNote.ENTITY, current, ["draft"], "issue");
          if (Array.isReadonlyArrayEmpty(current.lines)) {
            return yield* Rules.violation("no-lines", "There is nothing on it");
          }
          const from = yield* creditable(current.invoiceId, company);
          const { invoice, earlier } = from;
          const date = yield* Effect.fromResult(
            CreditRules.creditedOn(invoice, {
              given: given(input.date),
              today: yield* todayAt(company),
            }),
          );
          const settled = yield* Effect.fromResult(CreditRules.settle(from, current.lines));
          const { lines, tax, base } = settled;
          yield* postings.check({
            documentType: CreditNote.ENTITY,
            id,
            companyId: company.id,
            accountCategory: current.accountCategory,
            lines,
            tax,
            base,
          });
          // The invoice's own version is what keeps two credit notes from taking the same amount.
          yield* invoiceDocuments.save(invoice, Rules.credited(invoice, [...earlier, settled]));

          return CreditRules.creditIssued(current, company, {
            ...settled,
            date,
            number: yield* numbers.next(company.id, CreditNote.documentType),
            issued: { ...(yield* Audit.stamp), reason: Option.none() },
          });
        }),
      );
    }),
    void: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* expecting(CreditNote.ENTITY, current, ["issued"], "void");
          const decided = yield* Effect.fromResult(
            CreditRules.creditVoided(
              current,
              { ...(yield* Audit.stamp), reason: given(input.reason) },
              { given: given(input.on), today: yield* todayAt(company) },
            ),
          );
          const invoice = yield* invoices.get(current.invoiceId);
          const left = Array.filter(yield* issuedFor(invoice.id), (each) => each.id !== id);
          yield* invoiceDocuments.save(invoice, Rules.credited(invoice, left));

          return decided;
        }),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What `CreditNotes` calls. */
export const creditNotes = Effect.map(dependencies, serviceOf);
