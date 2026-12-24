/**
 * The persistence port for journals, and its in-memory layer.
 *
 * It also adds up what was posted to each account, which a database does
 * over its rows rather than by reading every journal.
 *
 * A repository checks no policy and records no event: a host changes
 * journals through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type * as Currency from "../Currency.js";
import * as Entity from "../Entity.js";
import { claiming } from "../internal/claiming.js";
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Account from "./Account.js";
import { nothing, plus, type Sums, sumsOf } from "./internal/entries.js";
import * as Journal from "./Journal.js";

/** Journals as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Journal.ENTITY, Journal.Journal);

/** Which journals to find: those that meet every condition given. */
export interface JournalQuery extends Query.Query<Journal.Journal> {
  /** They are posted, to one of these accounts. */
  readonly accountIds?: ReadonlyArray<string>;
  /** A module recorded them by one of these keys. */
  readonly keys?: ReadonlyArray<string>;
  /** A module recorded them for the document with one of these ids. */
  readonly sourceIds?: ReadonlyArray<string>;
  /** They take back one of these journals. */
  readonly reversesIds?: ReadonlyArray<string>;
}

const given = Option.fromUndefinedOr;

/** Whether a journal meets the conditions that a `Query` does not have. */
export const matches = (row: Journal.Journal, query: JournalQuery): boolean =>
  holds(
    given(query.accountIds),
    (ids) =>
      row.status === "posted" &&
      Arr.some(row.lines, ({ accountId }) => Arr.contains(ids, accountId)),
  ) &&
  holds(given(query.keys), isAmong(row.key)) &&
  holds(given(query.sourceIds), isAmong(Option.map(row.source, ({ entityId }) => entityId))) &&
  holds(given(query.reversesIds), isAmong(row.reversesId));

/** What to add up. */
export interface TotalsQuery {
  /** The company. */
  readonly companyId: Tenancy.CompanyId;
  /** The accounts: every one unless given. */
  readonly accountIds?: ReadonlyArray<Account.AccountId>;
  /** The first day that counts: the beginning unless given. */
  readonly from?: CalendarDate.CalendarDate;
  /** The last day that counts: the end unless given. */
  readonly to?: CalendarDate.CalendarDate;
}

/** What was posted to an account, in whole minor units of a currency. */
export interface Total extends Sums {
  /** The account. */
  readonly accountId: Account.AccountId;
  /** The currency of the journals. */
  readonly currency: Currency.CurrencyCode;
}

/** What a repository of journals does; none is ever archived. */
export interface Port extends Omit<
  PortOf<typeof entity>,
  "find" | "archive" | "restore" | "execute"
> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: JournalQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Journal.Journal, Journal.JournalId>["find"]>;
  /** What the posted journals come to in each account they are posted to. */
  readonly totals: (
    query: TotalsQuery,
  ) => Effect.Effect<ReadonlyArray<Total>, BizError.Unavailable, Tenancy.TenantContext>;
}

/** The persistence port for journals, scoped to the current tenant. */
export class JournalRepository extends Context.Service<JournalRepository, Port>()(
  "@effect-biz/ledger/JournalRepository/JournalRepository",
) {}

/** A module records a thing once, and a journal is taken back once. */
const keysOf = ({ companyId, key, reversesId }: Journal.Journal): ReadonlyArray<string> => [
  ...Option.toArray(Option.map(key, (each) => `${companyId}/key/${each}`)),
  ...Option.toArray(Option.map(reversesId, (each) => `${companyId}/reverses/${each}`)),
];

const totalsOf = (
  journals: Iterable<Journal.Journal>,
  { companyId, accountIds, from, to }: TotalsQuery,
): ReadonlyArray<Total> => {
  const counted = Arr.filter(
    Arr.fromIterable(journals),
    (each) =>
      each.status === "posted" &&
      each.companyId === companyId &&
      holds(given(from), (day) => each.date >= day) &&
      holds(given(to), (day) => each.date <= day),
  );
  const totals = Arr.flatMap(counted, ({ currency, lines }) =>
    Arr.map(HashMap.toEntries(sumsOf(lines)), ([accountId, sums]) => ({
      accountId,
      currency,
      ...sums,
    })),
  );
  const byAccount = Arr.reduce(
    Arr.filter(totals, ({ accountId }) => holds(given(accountIds), Arr.contains(accountId))),
    HashMap.empty<string, Total>(),
    (so, total) =>
      HashMap.modifyAt(so, `${total.accountId}/${total.currency}`, (before) =>
        Option.some({
          ...total,
          ...plus(
            total,
            Option.getOrElse(before, () => nothing),
          ),
        }),
      ),
  );
  return HashMap.toValues(byAccount);
};

/**
 * An in-memory repository of journals, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as JournalRepository from "@thomasfosterau/effect-biz/ledger/JournalRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* JournalRepository.JournalRepository;
 *   return (yield* repository.find({ eq: { status: "posted" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(JournalRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<JournalRepository> = Layer.effect(
  JournalRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Journal.JournalId, Journal.Journal>();
    const repository = Memory.repository(store, entity);
    return JournalRepository.of({
      ...repository,
      ...(yield* claiming(Journal.ENTITY, keysOf, repository)),
      find: findIn(store, matches, { searchable: ["description"] }),
      totals: (query) =>
        Effect.map(Memory.rows(store), (rows) => totalsOf(HashMap.values(rows), query)),
    });
  }),
);
