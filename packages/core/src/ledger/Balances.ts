/**
 * The balance service: what is in a company's ledger, added up from what
 * was posted. Nothing of it is stored, so it is never out of step.
 *
 * See {@link Balances} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import type { CallContext } from "../internal/crud.js";
import { authorizing, refuseIf, todayAt, validated } from "../internal/service.js";
import * as Money from "../Money.js";
import type * as Account from "./Account.js";
import * as AccountRepository from "./AccountRepository.js";
import * as Balance from "./Balance.js";
import { balanceOf, net, nothing, plus, sumsOf, violation } from "./internal/entries.js";
import * as JournalRepository from "./JournalRepository.js";

const verbs = ["read"] as const;

/** What a caller may do with balances. */
export type Verb = (typeof verbs)[number];

/** The kind of entity that {@link actions} are on: a company's ledger, by the company's id. */
export const ENTITY = "Ledger";

/** The actions this service authorises, on `Ledger::"<company id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ledger", Verb> = Authorization.catalogue({
  resource: "ledger",
  entityType: ENTITY,
  verbs,
});

/** What reading a balance fails with. */
export type ReadError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation;

/** The balance service's shape. */
export interface Service {
  /** What each account of a company came to at the end of a day. */
  readonly trialBalance: (
    input: Balance.TrialBalanceInput,
  ) => Effect.Effect<Balance.TrialBalance, ReadError, CallContext>;
  /** What was posted to an account over some days, a page at a time. */
  readonly activity: (
    accountId: Account.AccountId,
    input?: Balance.ActivityInput,
  ) => Effect.Effect<Balance.Activity, ReadError, CallContext>;
}

/**
 * The {@link Balances} service.
 *
 * @example
 * ```ts
 * import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
 *
 * console.log(Balances.actions.action("read")); // "ledger:read"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Balances extends Context.Service<Balances, Service>()(
  "@effect-biz/ledger/Balances/Balances",
) {}

const dependencies = Effect.all(
  {
    accounts: AccountRepository.AccountRepository,
    journals: JournalRepository.JournalRepository,
    companies: Company.CompanyRepository,
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const byCode: O.Order<Balance.Row> = O.mapInput(O.String, ({ code }) => code);

const serviceOf = ({
  accounts,
  journals,
  companies,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  /** What was posted, all of it in the base currency the company has now. */
  const totalsIn = Effect.fnUntraced(function* (
    { id, baseCurrency }: Company.Company,
    query: Omit<JournalRepository.TotalsQuery, "companyId">,
  ) {
    const totals = yield* journals.totals({ ...query, companyId: id });
    yield* refuseIf(
      Arr.some(totals, ({ currency }) => currency !== baseCurrency),
      () =>
        violation("other-currency", "There are journals in what was the base currency before", {
          currency: baseCurrency,
        }),
    );
    return totals;
  });

  return {
    trialBalance: Effect.fn("Balances.trialBalance")(function* (raw) {
      const { companyId, asAt } = yield* validated(Balance.TrialBalanceInput, raw);
      yield* authorize("read", companyId);
      const company = yield* companies.get(companyId);
      const to = asAt ?? (yield* todayAt(company));
      const money = (minor: bigint) => Money.fromMinorUnits(minor, company.baseCurrency);
      const left = Arr.filter(
        yield* totalsIn(company, { to }),
        ({ debit, credit }) => debit !== credit,
      );
      const known = HashMap.fromIterable(
        Arr.map(
          yield* accounts.getMany(Arr.map(left, ({ accountId }) => accountId)),
          (each) => [each.id, each] as const,
        ),
      );
      const sides = Arr.map(left, (total) => ({ accountId: total.accountId, ...net(total) }));
      const rows = yield* Effect.forEach(
        sides,
        ({ accountId, debit, credit }) =>
          Effect.map(
            // No account that was posted to is ever deleted.
            Effect.orDie(Effect.fromOption(HashMap.get(known, accountId))),
            ({ code, name, kind }) => ({
              accountId,
              code,
              name,
              kind,
              debit: money(debit),
              credit: money(credit),
            }),
          ),
        { concurrency: 1 },
      );
      const { debit, credit } = Arr.reduce(sides, nothing, plus);
      return {
        companyId,
        asAt: to,
        rows: Arr.sort(rows, byCode),
        debit: money(debit),
        credit: money(credit),
      };
    }),
    activity: Effect.fn("Balances.activity")(function* (accountId, raw = {}) {
      const { from, to, limit, cursor } = yield* validated(Balance.ActivityInput, raw);
      const { companyId } = yield* accounts.get(accountId);
      yield* authorize("read", companyId);
      const company = yield* companies.get(companyId);
      const until = { accountIds: [accountId], ...(to !== undefined && { to }) };
      const sumOf = (query: Omit<JournalRepository.TotalsQuery, "companyId">) =>
        Effect.map(totalsIn(company, query), Arr.reduce(nothing, plus));
      const before =
        from === undefined
          ? nothing
          : yield* sumOf({ accountIds: [accountId], to: CalendarDate.addDays(from, -1) });
      const within = yield* sumOf({ ...until, ...(from !== undefined && { from }) });
      const { items, nextCursor } = yield* journals.find(
        {
          eq: { companyId },
          range: {
            date: {
              ...(from !== undefined && { gte: from }),
              ...(to !== undefined && { lte: to }),
            },
          },
          accountIds: [accountId],
          sort: [{ field: "date", direction: "asc" }],
        },
        {
          ...(limit !== undefined && { limit }),
          ...(cursor !== undefined && { cursor }),
        },
      );
      return {
        accountId,
        opening: balanceOf(before, company.baseCurrency),
        closing: balanceOf(plus(before, within), company.baseCurrency),
        entries: Arr.map(items, (journal) => {
          const { debit, credit } = Option.getOrElse(
            HashMap.get(sumsOf(journal.lines), accountId),
            () => nothing,
          );
          return {
            journalId: journal.id,
            number: journal.number,
            date: journal.date,
            description: journal.description,
            source: journal.source,
            debit: Money.fromMinorUnits(debit, company.baseCurrency),
            credit: Money.fromMinorUnits(credit, company.baseCurrency),
          };
        }),
        nextCursor,
      };
    }),
  };
};

/** The {@link Balances} service's layer. */
export const layer: Layer.Layer<
  Balances,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Balances, Effect.map(dependencies, serviceOf));
