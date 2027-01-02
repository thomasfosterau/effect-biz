/** What `Bills` does, over its table. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import type * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import type * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";
import { Rules } from "@thomasfosterau/effect-biz/bills/ProviderInternal";
import * as Settings from "@thomasfosterau/effect-biz/bills/Settings";
import * as SettingsEvent from "@thomasfosterau/effect-biz/bills/SettingsEvent";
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
  type Decided,
  documents,
  everyPage,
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
import * as BilledOrder from "./billedOrder.js";
import { BillStore } from "./stores.js";

/** What was decided of a bill. */
interface Counted extends Decided<Bill.Bill> {
  /**
   * What its orders were billed when it was decided, if that is what it was
   * decided on. It is counted onto that and no later read, so that whoever is
   * overtaken by another bill decides again.
   */
  readonly billed?: ReadonlyArray<BilledOrder.BilledOrder>;
}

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
    const change = changer(store, companies, unitOfWork);

    /** Keeps what approved bills have of each order that a bill names. */
    const count = (
      bill: Bill.Bill,
      now: "counts" | "no-longer-counts",
      before: ReadonlyArray<BilledOrder.BilledOrder>,
    ) =>
      Effect.forEach(
        Rules.orderIdsOf(bill.lines),
        Effect.fnUntraced(function* (id) {
          const current = Array.findFirst(before, (each) => each.id === id);
          const lines = Rules.tallied(
            Option.match(current, { onNone: () => [], onSome: (each) => each.lines }),
            bill,
            id,
            now,
          );
          yield* Option.match(current, {
            onNone: () =>
              Effect.flatMap(Audit.created, (audit) =>
                bills.billedOrders.insert(new BilledOrder.BilledOrder({ id, lines, audit })),
              ),
            onSome: (each) =>
              bills.billedOrders.update(new BilledOrder.BilledOrder({ ...fieldsOf(each), lines })),
          });
        }),
        { concurrency: 1, discard: true },
      );

    return {
      bills,
      companies,
      unitOfWork,
      store,
      /** Changes a bill, and what its orders are billed once it counts or no longer does. */
      change: <E, R>(
        load: Parameters<typeof change>[0],
        decide: (current: Bill.Bill, company: Company.Company) => Effect.Effect<Counted, E, R>,
      ) =>
        change(load, (current, company) =>
          Effect.tap(
            decide(current, company),
            Effect.fnUntraced(function* ({ next, billed }) {
              if (Rules.isCounted(next) === Rules.isCounted(current)) return;
              yield* count(
                next,
                Rules.isCounted(next) ? "counts" : "no-longer-counts",
                billed ?? (yield* bills.billedOrders.among(Rules.orderIdsOf(next.lines))),
              );
            }),
          ),
        ),
    };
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

  /** What was ordered, received and billed of some orders. */
  const ordersOf = (orderIds: ReadonlyArray<Bill.OrderLink["orderId"]>) =>
    Effect.forEach(orderIds, (id) => receiving.matchData(id), { concurrency: 1 });

  /** The lines that the supplier wrote, with what the orders they name say of them. */
  const linesOf = Effect.fnUntraced(function* (
    header: Rules.Header,
    inputs: Bill.CreateInput["lines"],
    { rounding }: Company.Company,
  ) {
    const orders = yield* ordersOf(
      Array.dedupe(
        Array.flatMap(inputs, ({ order }) => (order === undefined ? [] : [order.orderId])),
      ),
    );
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
    const profile = yield* profileOf(companyId, supplierId);
    const treatment = Option.flatMap(profile, ({ taxTreatment }) => taxTreatment);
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

    return {
      tax,
      total,
      schedule,
      dueOn: schedule.dueOn,
      accountCategory: Option.flatMap(profile, ({ accountCategory }) => accountCategory),
      base,
    };
  });

  /** How far off the company lets a bill be. */
  const tolerancesNow = Effect.fnUntraced(function* () {
    const settings = yield* bills.settings.of(yield* Tenancy.currentCompany);

    return Option.getOrElse(settings, () => Settings.unset).tolerances;
  });

  /** What of a bill is further off than the company lets through, and what its orders were billed then. */
  const matchOf = Effect.fnUntraced(function* (bill: Parameters<typeof Rules.mismatchesOf>[0]) {
    const orderIds = Rules.orderIdsOf(bill.lines);
    const orders = yield* ordersOf(orderIds);
    const billed = yield* bills.billedOrders.among(orderIds);

    return {
      billed,
      mismatches: Rules.mismatchesOf(
        bill,
        orders,
        Array.flatMap(billed, ({ lines }) => lines),
        yield* tolerancesNow(),
      ),
    };
  });

  /** What of a credit note is further off from its return than the company lets through. */
  const creditMatchOf = Effect.fnUntraced(function* (
    credit: Pick<Bill.Bill, "kind" | "returnId" | "lines" | "tax" | "base">,
  ) {
    const orderIds = Rules.orderIdsOf(credit.lines);
    const orders = yield* ordersOf(orderIds);
    const back = yield* Effect.fromResult(Rules.returnedOf(credit, orders));
    if (Option.isNone(back)) return Option.none();
    // Read before the credits, so that whoever reads fewer of them conflicts.
    const billed = yield* bills.billedOrders.among(orderIds);
    const before = yield* everyPage((page) =>
      bills.find({ eq: { status: "approved" }, returnIds: [back.value.returnId] }, page),
    );

    return Option.some({
      billed,
      mismatches: Rules.creditMismatchesOf(
        credit,
        back.value,
        orders,
        before,
        yield* tolerancesNow(),
      ),
    });
  });

  /** Refuses a return that the supplier does not credit, or that none of the orders has. */
  const checkReturn = Effect.fnUntraced(function* (
    bill: Pick<Bill.Bill, "kind" | "returnId" | "lines">,
  ) {
    if (Option.isNone(bill.returnId)) return;
    yield* Effect.fromResult(Rules.returnedOf(bill, yield* ordersOf(Rules.orderIdsOf(bill.lines))));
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
          const returnId = Option.fromUndefinedOr(input.returnId);
          yield* checkReturn({ kind: header.kind, returnId, lines });
          const next = Rules.derived({
            ...header,
            returnId,
            ...(yield* amountsOf({ ...header, lines }, company)),
            id,
            number: yield* numbers.next(companyId, Bill.documentType),
            supplier,
            lines,
            note: Option.fromUndefinedOr(input.note),
            mismatches: Option.none(),
            submission: Option.none(),
            approved: Option.none(),
            rejected: Option.none(),
            voided: Option.none(),
            disputed: Option.none(),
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
          yield* checkReturn(next);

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
          const { kind, returnId, lines } = current;
          // A credit note that names no return is matched to nothing.
          const match =
            kind === "bill"
              ? Option.some(yield* matchOf({ lines, ...amounts }))
              : yield* creditMatchOf({ kind, returnId, lines, ...amounts });
          const mismatches = Option.map(match, (each) => each.mismatches);
          const changes = { ...amounts, mismatches };
          // What was ordered and received, or went back, needs nobody's yes.
          if (Option.isSome(match) && Array.isReadonlyArrayEmpty(match.value.mismatches)) {
            const { billed } = match.value;
            return { ...Rules.approved(current, changes, yield* Audit.stamp), billed };
          }
          const submission = yield* approvals.ask(
            Bill.ENTITY,
            id,
            { amount: amounts.total },
            comment,
          );
          const stamp = yield* Audit.stamp;

          return Option.match(submission, {
            onNone: () => Rules.approved(current, changes, stamp),
            onSome: ({ requestId }) =>
              Rules.decided(current, { ...changes, rejected: Option.none(), submission }, (next) =>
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
    dispute: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["approved"], "dispute");
          yield* refuseIf(
            Option.isSome(current.disputed),
            () =>
              new BizError.InvalidTransition({
                entity: Bill.ENTITY,
                id,
                from: "disputed",
                command: "dispute",
              }),
          );

          return Rules.disputed(current, reason, yield* Audit.stamp);
        }),
      );
    }),
    endDispute: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Option.isSome(current.disputed)
          ? Effect.succeed(Rules.undisputed(current))
          : Effect.fail(
              new BizError.InvalidTransition({
                entity: Bill.ENTITY,
                id,
                from: current.status,
                command: "endDispute",
              }),
            ),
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

/** What `BillSettings` calls. */
export const settings = Effect.map(
  Effect.all(
    {
      bills: BillStore,
      recorder: EventRecorder.EventRecorder,
      ids: Id.IdGenerator,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ bills: stored, recorder, ids, unitOfWork }): BillSettings.Implementation => {
    const store = documents(Settings.ENTITY, stored.settings, recorder);
    return {
      get: Effect.gen(function* () {
        return yield* stored.settings.of(yield* Tenancy.currentCompany);
      }),
      configure: Effect.fnUntraced(function* (input) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* Effect.provideService(
          Id.generate(Settings.SettingsId),
          Id.IdGenerator,
          ids,
        );
        const decided = (next: Settings.Settings) => ({
          next,
          events: [happened(SettingsEvent.Configured, { settingsId: next.id, companyId })],
        });
        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const current = yield* stored.settings.of(companyId);
            const tolerances = {
              ...Option.getOrElse(current, () => Settings.unset).tolerances,
              ...input,
            };
            if (Option.isSome(current)) {
              const next = new Settings.Settings({ ...fieldsOf(current.value), tolerances });
              return yield* store.save(current.value, decided(next));
            }
            const audit = yield* Audit.created;
            return yield* store.insert(
              decided(new Settings.Settings({ id, companyId, tolerances, audit })),
            );
          }),
        );
      }),
    };
  },
);
