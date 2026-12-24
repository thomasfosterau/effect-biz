/**
 * The journal service: what is entered in a company's ledger.
 *
 * People write drafts and post them. The modules above this one `record`
 * what happened, at once and in their own unit of work. Either way the
 * debits are equal to the credits, and what is posted never changes: a
 * journal is taken back by its opposite.
 *
 * See {@link Journals} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import * as Currency from "../Currency.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Id from "../Id.js";
import { fieldsOf } from "../internal/copying.js";
import { type CallContext, toolkit } from "../internal/crud.js";
import {
  authorizing,
  changer,
  documents,
  expecting,
  happened,
  refuseIf,
  todayAt,
  validated,
} from "../internal/service.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import type * as Account from "./Account.js";
import * as AccountRepository from "./AccountRepository.js";
import type * as Accounts from "./Accounts.js";
import { checkBalance, opposite, violation } from "./internal/entries.js";
import * as Journal from "./Journal.js";
import * as JournalEvent from "./JournalEvent.js";
import * as JournalRepository from "./JournalRepository.js";

const verbs = ["create", "read", "list", "update", "post", "cancel", "reverse", "record"] as const;

/** What a caller may do with journals. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `Journal::"<id>"`, for the host's
 * `AuthorizationModel`. Whoever does what a module records needs
 * `journal:record`, on `Journal::"*"`.
 */
export const actions: Authorization.Catalogue<"journal", Verb> = Authorization.catalogue({
  resource: "journal",
  entityType: Journal.ENTITY,
  verbs,
});

/** What a command on a journal gives. */
type Changed<R = never> = Effect.Effect<
  Journal.Journal,
  Exclude<Accounts.ChangeError, BizError.AlreadyExists>,
  CallContext | R
>;

/** The journal service's shape. */
export interface Service {
  /** Writes a draft for the current company. It need not balance yet. */
  readonly create: (input: Journal.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft. */
  readonly update: (id: Journal.JournalId, input: Journal.UpdateInput, version?: number) => Changed;
  /**
   * Posts a draft: it has a number from now on, and never changes. Its debits
   * are equal to its credits (`ledger.unbalanced`), and its accounts take
   * postings by hand.
   */
  readonly post: (id: Journal.JournalId, version?: number) => Changed;
  /** Cancels a draft. */
  readonly cancel: (id: Journal.JournalId, version?: number) => Changed;
  /**
   * Takes back a posted journal, once, with one that is its opposite, and
   * gives that one. What a module recorded is taken back in that module
   * (`ledger.recorded-by-module`).
   */
  readonly reverse: (
    id: Journal.JournalId,
    input?: Journal.ReverseInput,
    version?: number,
  ) => Changed;
  /**
   * Posts what a module records, in the caller's unit of work if there is
   * one, to control accounts too. A key that was recorded before gives the
   * journal there is, whatever the rest of the input says.
   *
   * One unit of work numbers one journal: put everything that a document
   * comes to in one.
   */
  readonly record: (input: Journal.RecordInput) => Changed;
  /** Takes back what a module recorded, as `record` posts. It takes `journal:record`. */
  readonly retract: (input: Journal.RetractInput) => Changed;
  /** The journal with this id. */
  readonly get: (
    id: Journal.JournalId,
  ) => Effect.Effect<
    Journal.Journal,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: JournalRepository.JournalQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Journal.Journal>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
}

/**
 * The {@link Journals} service.
 *
 * @example
 * ```ts
 * import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
 *
 * console.log(Journals.actions.action("post")); // "journal:post"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Journals extends Context.Service<Journals, Service>()(
  "@effect-biz/ledger/Journals/Journals",
) {}

const dependencies = Effect.all(
  {
    repository: JournalRepository.JournalRepository,
    accounts: AccountRepository.AccountRepository,
    companies: Company.CompanyRepository,
    numbers: Effect.service(NumberSequence.NumberSequences),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    tools: toolkit,
  },
  { concurrency: 1 },
);

/** What a new journal is made of, beside who posts it and when. */
type Entry = Pick<
  Journal.Journal,
  "date" | "description" | "lines" | "source" | "key" | "reversesId"
>;

const latest = O.max<CalendarDate.CalendarDate>(O.String);

const serviceOf = ({
  repository,
  accounts,
  companies,
  numbers,
  rates,
  tools: { unitOfWork, recorder, ids, authorizer },
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const store = documents<Journal.Journal, Journal.JournalId>(Journal.ENTITY, repository, recorder);
  const change = changer(store, companies, unitOfWork);
  const newId = Effect.provideService(Id.generate(Journal.JournalId), Id.IdGenerator, ids);

  /** A line in the base currency, with what it was in its own. */
  const priced = Effect.fnUntraced(function* (
    { baseCurrency, rounding }: Company.Company,
    on: CalendarDate.CalendarDate,
    { accountId, side, amount, rate: named, base, memo }: Journal.LineInput,
    index: number,
  ) {
    const line = { accountId, side, memo: Option.fromUndefinedOr(memo) };
    if (amount.currency === baseCurrency) {
      yield* refuseIf(named !== undefined || base !== undefined, () =>
        BizError.invalid(
          ["lines", index, "amount"],
          "An amount in the base currency has no rate and no other amount",
        ),
      );
      return { ...line, amount, original: Option.none() };
    }
    const rate = named ?? (yield* rates.rate({ from: amount.currency, to: baseCurrency, on }));
    yield* refuseIf(rate.from !== amount.currency || rate.to !== baseCurrency, () =>
      BizError.invalid(
        ["lines", index, "rate"],
        `Not a rate from ${amount.currency} to ${baseCurrency}`,
      ),
    );
    yield* refuseIf(base !== undefined && base.currency !== baseCurrency, () =>
      BizError.invalid(["lines", index, "base"], `Not in ${baseCurrency}`),
    );
    const policy = new Rounding.RoundingPolicy({
      mode: rounding.mode,
      scale: Currency.minorUnits(baseCurrency),
    });
    return {
      ...line,
      amount: base ?? (yield* Effect.fromResult(ExchangeRate.convert(amount, rate, policy))),
      original: Option.some({ amount, rate }),
    };
  });

  const pricedLines = (
    company: Company.Company,
    on: CalendarDate.CalendarDate,
    lines: ReadonlyArray<Journal.LineInput>,
  ): Effect.Effect<
    ReadonlyArray<Journal.Line>,
    BizError.ValidationError | BizError.BusinessRuleViolation | BizError.Unavailable,
    Tenancy.TenantContext
  > => Effect.forEach(lines, (line, index) => priced(company, on, line, index), { concurrency: 1 });

  /** Refuses lines on accounts that do not take them: a person's never go to a control account. */
  const checkAccounts = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    lines: ReadonlyArray<Journal.Line>,
    by: "person" | "module",
  ) {
    const named = Arr.dedupe(Arr.map(lines, ({ accountId }) => accountId));
    const known = HashMap.fromIterable(
      Arr.map(yield* accounts.getMany(named), (each) => [each.id, each] as const),
    );
    const refusalOf = (
      accountId: Account.AccountId,
    ): Option.Option<BizError.BusinessRuleViolation> => {
      const refused = (code: string, reason: string) =>
        Option.some(violation(code, reason, { accountId }));
      const account = HashMap.get(known, accountId);
      if (!Option.exists(account, (each) => each.companyId === companyId)) {
        return refused("unknown-account", "The company has no such account");
      }
      if (Option.exists(account, Audit.isArchived)) {
        return refused("account-archived", "Nothing is posted to an archived account");
      }
      if (Option.exists(account, ({ isGroup }) => isGroup)) {
        return refused("account-is-group", "Nothing is posted to a group");
      }
      return by === "person" && Option.exists(account, ({ isControl }) => isControl)
        ? refused("control-account", "Only the module that keeps the account posts to it")
        : Option.none();
    };
    yield* Option.match(Arr.head(Arr.getSomes(Arr.map(named, refusalOf))), {
      onNone: () => Effect.void,
      onSome: (refusal) => Effect.fail(refusal),
    });
  });

  /** Refuses what cannot be in the ledger for good. */
  const checkEntry = Effect.fnUntraced(function* (
    { id, baseCurrency }: Company.Company,
    lines: ReadonlyArray<Journal.Line>,
    by: "person" | "module",
  ) {
    yield* refuseIf(
      Arr.some(lines, ({ amount }) => amount.currency !== baseCurrency),
      () =>
        violation("other-currency", "A journal is in the company's base currency", {
          currency: baseCurrency,
        }),
    );
    yield* Effect.fromResult(checkBalance(lines));
    yield* checkAccounts(id, lines, by);
  });

  /** Posts a new journal, all at once. */
  const enter = Effect.fnUntraced(function* (
    company: Company.Company,
    entry: Entry,
    by: "person" | "module",
  ) {
    yield* checkEntry(company, entry.lines, by);
    const next = new Journal.Journal({
      ...entry,
      id: yield* newId,
      companyId: company.id,
      number: Option.some(yield* numbers.next(company.id, Journal.documentType)),
      status: "posted",
      currency: company.baseCurrency,
      postedAt: Option.some(yield* DateTime.now),
      audit: yield* Audit.created,
    });
    return yield* store.insert({
      next,
      events: [happened(JournalEvent.Posted, JournalEvent.payloadOf(next))],
    });
  });

  /** Posts the opposite of a posted journal. */
  const takeBack = Effect.fnUntraced(function* (
    company: Company.Company,
    journal: Journal.Journal,
    entry: Pick<Entry, "date" | "description" | "source" | "key">,
    by: "person" | "module",
  ) {
    const details = { journalId: journal.id };
    yield* refuseIf(Option.isSome(journal.reversesId), () =>
      violation("is-a-reversal", "What takes a journal back is not taken back itself", details),
    );
    const { items } = yield* repository
      .find({ reversesIds: [journal.id] }, { limit: 1 })
      .pipe(Effect.catchTag("ValidationError", Effect.die));
    yield* refuseIf(Arr.isReadonlyArrayNonEmpty(items), () =>
      violation("already-reversed", "The journal was taken back before", details),
    );
    yield* refuseIf(entry.date < journal.date, () =>
      violation(
        "reversed-before",
        "A journal is not taken back before the day it counts on",
        details,
      ),
    );
    return yield* enter(
      company,
      { ...entry, lines: opposite(journal.lines), reversesId: Option.some(journal.id) },
      by,
    );
  });

  /** What a module recorded by a key. */
  const recorded = (companyId: Tenancy.CompanyId, key: Journal.Key) =>
    repository.find({ eq: { companyId }, keys: [key] }, { limit: 1 }).pipe(
      Effect.catchTag("ValidationError", Effect.die),
      Effect.map(({ items }) => Arr.head(items)),
    );

  /** Records something once. */
  const once = <E, R>(
    { companyId, key }: Pick<Journal.RecordInput, "companyId" | "key">,
    enterIt: (company: Company.Company) => Effect.Effect<Journal.Journal, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const before = yield* recorded(companyId, key);
        if (Option.isSome(before)) return before.value;
        return yield* enterIt(yield* companies.get(companyId)).pipe(Tenancy.withCompany(companyId));
      }),
    );

  return {
    create: Effect.fn("Journals.create")(function* (raw) {
      const input = yield* validated(Journal.CreateInput, raw);
      yield* authorize("create", "*");
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const date = input.date ?? (yield* todayAt(company));
          const lines = yield* pricedLines(company, date, input.lines);
          yield* checkAccounts(companyId, lines, "person");
          const next = new Journal.Journal({
            id: yield* newId,
            companyId,
            number: Option.none(),
            status: "draft",
            date,
            description: input.description,
            currency: company.baseCurrency,
            lines,
            source: Option.none(),
            key: Option.none(),
            reversesId: Option.none(),
            postedAt: Option.none(),
            audit: yield* Audit.created,
          });
          return yield* store.insert({
            next,
            events: [happened(JournalEvent.Created, JournalEvent.payloadOf(next))],
          });
        }),
      );
    }),
    update: Effect.fn("Journals.update")(function* (id, raw, version) {
      const input = yield* validated(Journal.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(
        store.load(id, version),
        Effect.fnUntraced(function* (journal, company) {
          yield* expecting(Journal.ENTITY, journal, ["draft"], "update");
          const { date = journal.date, description = journal.description } = input;
          const lines =
            input.lines === undefined
              ? journal.lines
              : yield* pricedLines(company, date, input.lines);
          yield* checkAccounts(company.id, lines, "person");
          const next = new Journal.Journal({
            ...fieldsOf(journal),
            date,
            description,
            lines,
            // The lines that stay say what they are in, and posting checks them.
            currency: input.lines === undefined ? journal.currency : company.baseCurrency,
          });
          return { next, events: [happened(JournalEvent.Updated, JournalEvent.payloadOf(next))] };
        }),
      );
    }),
    post: Effect.fn("Journals.post")(function* (id, version) {
      yield* authorize("post", id);
      return yield* change(
        store.load(id, version),
        Effect.fnUntraced(function* (journal, company) {
          yield* expecting(Journal.ENTITY, journal, ["draft"], "post");
          yield* checkEntry(company, journal.lines, "person");
          const next = new Journal.Journal({
            ...fieldsOf(journal),
            number: Option.some(yield* numbers.next(company.id, Journal.documentType)),
            status: "posted",
            currency: company.baseCurrency,
            postedAt: Option.some(yield* DateTime.now),
          });
          return { next, events: [happened(JournalEvent.Posted, JournalEvent.payloadOf(next))] };
        }),
      );
    }),
    cancel: Effect.fn("Journals.cancel")(function* (id, version) {
      yield* authorize("cancel", id);
      return yield* change(
        store.load(id, version),
        Effect.fnUntraced(function* (journal) {
          yield* expecting(Journal.ENTITY, journal, ["draft"], "cancel");
          const next = new Journal.Journal({ ...fieldsOf(journal), status: "cancelled" });
          return { next, events: [happened(JournalEvent.Cancelled, JournalEvent.payloadOf(next))] };
        }),
      );
    }),
    reverse: Effect.fn("Journals.reverse")(function* (id, raw = {}, version) {
      const input = yield* validated(Journal.ReverseInput, raw);
      yield* authorize("reverse", id);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const journal = yield* store.load(id, version);
          yield* expecting(Journal.ENTITY, journal, ["posted"], "reverse");
          yield* refuseIf(Option.isSome(journal.key), () =>
            violation("recorded-by-module", "The module that recorded a journal takes it back", {
              journalId: id,
            }),
          );
          const company = yield* companies.get(journal.companyId);
          return yield* takeBack(
            company,
            journal,
            {
              date: input.date ?? latest(yield* todayAt(company), journal.date),
              description: input.description ?? journal.description,
              source: Option.none(),
              key: Option.none(),
            },
            "person",
          ).pipe(Tenancy.withCompany(company.id));
        }),
      );
    }),
    record: Effect.fn("Journals.record")(function* (raw) {
      const input = yield* validated(Journal.RecordInput, raw);
      yield* authorize("record", "*");
      return yield* once(
        input,
        Effect.fnUntraced(function* (company) {
          const { date, description, key } = input;
          const lines = yield* pricedLines(company, date, input.lines);
          const source = Option.fromUndefinedOr(input.source);
          return yield* enter(
            company,
            { date, description, lines, source, key: Option.some(key), reversesId: Option.none() },
            "module",
          );
        }),
      );
    }),
    retract: Effect.fn("Journals.retract")(function* (raw) {
      const input = yield* validated(Journal.RetractInput, raw);
      yield* authorize("record", "*");
      return yield* once(
        input,
        Effect.fnUntraced(function* (company) {
          const journal = yield* Effect.flatMap(recorded(company.id, input.retracts), (found) =>
            Effect.fromOption(
              found,
              () => new BizError.NotFound({ entity: Journal.ENTITY, id: input.retracts }),
            ),
          );
          return yield* takeBack(
            company,
            journal,
            {
              date: input.date,
              description: input.description ?? journal.description,
              source: Option.orElse(Option.fromUndefinedOr(input.source), () => journal.source),
              key: Option.some(input.key),
            },
            "module",
          );
        }),
      );
    }),
    get: Effect.fn("Journals.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("Journals.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* repository.find(query, request);
    }),
  };
};

/** The {@link Journals} service's layer. */
export const layer: Layer.Layer<
  Journals,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Journals, Effect.map(dependencies, serviceOf));
