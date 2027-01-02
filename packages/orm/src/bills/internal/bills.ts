/** What `Bills` does, over its table. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import type * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import { Rules } from "@thomasfosterau/effect-biz/bills/ProviderInternal";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import {
  changer,
  documents,
  expecting,
  fieldsOf,
  happened,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Conversion from "@thomasfosterau/effect-biz/tax/Conversion";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { BillStore } from "./stores.js";

/** What changes stored bills, for the service and the subscribers alike. */
export const changing = Effect.map(
  Effect.all(
    {
      bills: BillStore,
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ bills, recorder, companies, unitOfWork }) => {
    const store = documents(Bill.ENTITY, bills, recorder);
    return { bills, companies, unitOfWork, store, change: changer(store, companies, unitOfWork) };
  },
);

const dependencies = Effect.all(
  {
    changing,
    approvals: approving,
    ids: Id.IdGenerator,
    numbers: NumberSequence.NumberSequences,
    parties: Parties.Parties,
    paymentTerms: PaymentTerms.PaymentTerms,
    profiles: Profiles.Profiles,
    rates: ExchangeRate.ExchangeRates,
    receiving: Receiving.Receiving,
    registry: Extension.ExtensionRegistry,
    taxes: Taxes.Taxes,
  },
  { concurrency: 1 },
);

/** What of a bill the amounts on it follow from. */
type Priced = Pick<
  Bill.Bill,
  "companyId" | "supplierId" | "currency" | "isTaxInclusive" | "date" | "paymentTerms" | "lines"
>;

const inState = (bill: Bill.Bill, allowed: ReadonlyArray<Bill.Status>, command: string) =>
  expecting(Bill.ENTITY, bill, allowed, command);

const serviceOf = ({
  changing: { bills, companies, unitOfWork, store, change },
  approvals,
  ids,
  numbers,
  parties,
  paymentTerms,
  profiles,
  rates,
  receiving,
  registry,
  taxes,
}: Effect.Success<typeof dependencies>): Bills.Implementation => {
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  const profileOf = (companyId: Tenancy.CompanyId, supplierId: Bill.Bill["supplierId"]) =>
    profiles.getSupplierProfile(companyId, supplierId).pipe(
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone),
    );

  /** The lines that the supplier wrote, with what the orders they name say of them. */
  const linesOf = Effect.fnUntraced(function* (
    header: Rules.Header,
    inputs: Bill.CreateInput["lines"],
    { rounding }: Company.Company,
  ) {
    const orderIds = Array.flatMap(inputs, ({ order }) =>
      order === undefined ? [] : [order.orderId],
    );
    const orders = yield* Effect.forEach(Array.dedupe(orderIds), (id) => receiving.matchData(id), {
      concurrency: 1,
    });
    return yield* Effect.forEach(
      inputs,
      Effect.fnUntraced(function* (input) {
        const id = yield* generate(Bill.LineId);
        return yield* Effect.fromResult(Rules.lineOf(header, id, input, orders, rounding.mode));
      }),
      { concurrency: 1 },
    );
  });

  /** The tax on a bill, what it comes to, and when that is to be paid. */
  const amountsOf = Effect.fnUntraced(function* (
    { companyId, supplierId, currency, isTaxInclusive, date, paymentTerms: code, lines }: Priced,
    { baseCurrency, rounding }: Company.Company,
  ) {
    const treatment = Option.flatMap(
      yield* profileOf(companyId, supplierId),
      ({ taxTreatment }) => taxTreatment,
    );
    const tax = yield* taxes.calculate({
      use: "purchases",
      on: date,
      currency,
      isTaxInclusive,
      ...(Option.isSome(treatment) && { treatment: treatment.value }),
      lines: Array.map(lines, ({ id, amount, taxCategory, taxCodeId }) => ({
        id,
        amount,
        ...(Option.isSome(taxCategory) && { category: taxCategory.value }),
        ...(Option.isSome(taxCodeId) && { taxCodeId: taxCodeId.value }),
      })),
    });
    const { gross: total } = tax;
    const schedule = yield* Option.match(code, {
      onNone: () =>
        Effect.succeed(
          new PaymentTerm.Schedule({
            instalments: [{ dueOn: date, amount: total }],
            dueOn: date,
            earlyPayment: Option.none(),
          }),
        ),
      onSome: (named) => paymentTerms.schedule({ code: named, on: date, total }),
    });
    const rate = yield* rates.rate({ from: currency, to: baseCurrency, on: date });
    const base = yield* Effect.fromResult(Conversion.convert(tax, rate, rounding.mode));

    return { tax, total, schedule, dueOn: schedule.dueOn, base };
  });

  /** Refuses a bill that the company has already. */
  const checkNew = Effect.fnUntraced(function* (
    bill: Parameters<typeof bills.numbered>[0],
    id: Option.Option<Bill.BillId>,
  ) {
    const other = yield* bills.numbered(bill);
    yield* refuseIf(
      Option.exists(other, (each) => !Option.contains(id, each.id)),
      () => new BizError.AlreadyExists({ entity: Bill.ENTITY, key: bill.supplierNumber }),
    );
  });

  return {
    create: Effect.fnUntraced(function* ({ lines: inputs, ...input }) {
      const id = yield* generate(Bill.BillId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const supplier = yield* parties.snapshot(input.supplierId, {
            purpose: "billing",
            companyId,
            from: company.country,
          });
          // A party that was merged is now the one that took its place.
          const { partyId: supplierId } = supplier;
          const profile = yield* profileOf(companyId, supplierId);
          const numbering = {
            companyId,
            supplierId,
            kind: input.kind ?? "bill",
            supplierNumber: input.supplierNumber,
          };
          yield* checkNew(numbering, Option.none());
          const currency =
            input.currency ??
            Option.getOrElse(
              Option.flatMap(profile, (terms) => terms.currency),
              () => company.baseCurrency,
            );
          const header = {
            ...numbering,
            currency,
            isTaxInclusive: input.isTaxInclusive ?? false,
            date: input.date,
            paymentTerms: Option.orElse(Option.fromUndefinedOr(input.paymentTerms), () =>
              Option.flatMap(profile, (terms) => terms.paymentTerms),
            ),
          };
          const lines = yield* linesOf(header, inputs, company);
          const next = Rules.derived({
            ...header,
            ...(yield* amountsOf({ ...header, lines }, company)),
            id,
            number: yield* numbers.next(companyId, Bill.documentType),
            supplier,
            lines,
            note: Option.fromUndefinedOr(input.note),
            submission: Option.none(),
            approved: Option.none(),
            rejected: Option.none(),
            voided: Option.none(),
            extensions: yield* registry.validate(Bill.ENTITY, input.extensions ?? {}),
            audit: yield* Audit.created,
          });
          return yield* store.insert({
            next,
            events: [happened(BillEvent.Created, BillEvent.payloadOf(next))],
          });
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* bills.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Bill.ENTITY, query.extensions);
      return yield* bills.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { lines: inputs, extensions, ...header }, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "update");
          const given = yield* registry.validate(Bill.ENTITY, extensions ?? {});
          const next = {
            ...fieldsOf(current),
            ...header,
            lines: inputs === undefined ? current.lines : yield* linesOf(current, inputs, company),
          };
          yield* checkNew(next, Option.some(id));

          return Rules.updated(current, {
            ...header,
            ...(yield* amountsOf(next, company)),
            lines: next.lines,
            extensions: { ...current.extensions, ...given },
          });
        }),
      );
    }),
    submit: Effect.fnUntraced(function* (id, comment, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "submit");
          const amounts = yield* amountsOf(current, company);
          const submission = yield* approvals.ask(
            Bill.ENTITY,
            id,
            { amount: amounts.total },
            comment,
          );
          const stamp = yield* Audit.stamp;

          return Option.match(submission, {
            onNone: () => Rules.approved(current, amounts, stamp),
            onSome: ({ requestId }) =>
              Rules.decided(current, { ...amounts, rejected: Option.none(), submission }, (next) =>
                happened(BillEvent.Submitted, { ...BillEvent.payloadOf(next), requestId }),
              ),
          });
        }),
      );
    }),
    revise: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["submitted"], "revise");
          yield* approvals.withdraw(current.submission);

          return Rules.updated(current, { submission: Option.none() });
        }),
      );
    }),
    void: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "submitted", "approved"], "void");
          yield* approvals.withdraw(current.submission);

          return Rules.voided(current, Option.fromUndefinedOr(reason), yield* Audit.stamp);
        }),
      );
    }),
  };
};

/** What `Bills` calls. */
export const bills = Effect.map(dependencies, serviceOf);
