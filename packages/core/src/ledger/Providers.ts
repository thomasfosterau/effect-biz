/**
 * Each company's choice of who keeps its ledger.
 *
 * {@link layer} provides the ledger's services over several providers of
 * them, and passes each call on to the one that the current company uses. An
 * application, and the modules that post, cannot tell it from one provider.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import type * as BizError from "../BizError.js";
import type * as Tenancy from "../Tenancy.js";
import * as Accounts from "./Accounts.js";
import * as Balances from "./Balances.js";
import * as FinancialStatements from "./FinancialStatements.js";
import * as JournalRecorder from "./JournalRecorder.js";
import * as Journals from "./Journals.js";
import * as Periods from "./Periods.js";

/** The services of a ledger, all of which a company's provider has. */
export type Services =
  | Accounts.Accounts
  | Journals.Journals
  | JournalRecorder.JournalRecorder
  | Balances.Balances
  | FinancialStatements.FinancialStatements
  | Periods.Periods;

/** Each provider's layer, under the host's name for it. */
export type Registry = Readonly<Record<string, Layer.Layer<Services, unknown, unknown>>>;

/** The providers there are, and which one each company uses. */
export interface Options<Providers extends Registry> {
  /** Each provider's layer, under the host's name for it. */
  readonly providers: Providers;
  /**
   * The name of the current company's provider, asked for at every call. Fail
   * with `Unavailable` for a company that has not chosen: what a module
   * posts for it is then tried again, and nothing is posted elsewhere.
   */
  readonly choose: Effect.Effect<
    NoInfer<keyof Providers>,
    BizError.Unavailable,
    Tenancy.TenantContext | Tenancy.CompanyContext
  >;
}

/**
 * The ledger's services, each call going to the current company's provider.
 *
 * Every provider is built with the layer, whether a company uses it or not.
 * The accounts, the journals and the keys of what was recorded stay with the
 * provider that has them, so move those before `choose` gives a company
 * another one.
 *
 * @example
 * ```ts
 * import { Effect, type Layer } from "effect";
 * import * as BizError from "@thomasfosterau/effect-biz/BizError";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Providers from "@thomasfosterau/effect-biz/ledger/Providers";
 *
 * const chosen = new Map([
 *   ["0190a6e4-1c2d-7abc-8def-0000000000c1", "database" as const],
 *   ["0190a6e4-1c2d-7abc-8def-0000000000c2", "xero" as const],
 * ]);
 *
 * export const eachToItsOwn = <E1, R1, E2, R2>(
 *   database: Layer.Layer<Providers.Services, E1, R1>, // such as effect-biz-orm's `Ledger.layer`
 *   xero: Layer.Layer<Providers.Services, E2, R2>, // such as one that you wrote
 * ) =>
 *   Providers.layer({
 *     providers: { database, xero },
 *     choose: Effect.flatMap(Tenancy.currentCompany, (companyId) =>
 *       Effect.fromNullishOr(chosen.get(companyId)).pipe(
 *         Effect.mapError(() => new BizError.Unavailable({ service: "Ledger" })),
 *       ),
 *     ),
 *   });
 *
 * console.log(chosen.size); // 2
 * ```
 */
export function layer<const Providers extends Registry>(
  options: Options<Providers>,
): Layer.Layer<
  Services,
  Layer.Error<Providers[keyof Providers]>,
  Layer.Services<Providers[keyof Providers]>
>;
export function layer({
  providers,
  choose,
}: Options<Registry>): Layer.Layer<Services, unknown, unknown> {
  return Layer.effectContext(
    Effect.gen(function* () {
      const built = yield* Effect.all(Record.map(providers, Layer.build), { concurrency: 1 });

      /** The current company's provider. A name that is not in the registry is a mistake of the host's. */
      const current = Effect.flatMap(choose, (name) =>
        Effect.orDie(Effect.fromOption(Record.get(built, name))),
      );
      /** Calls a service of the current company's provider. */
      const calling =
        <I extends Services, Service>(service: Context.Key<I, Service>) =>
        <A, Refusal, Needs>(call: (provider: Service) => Effect.Effect<A, Refusal, Needs>) =>
          Effect.flatMap(current, (provider) => call(Context.get(provider, service)));
      const accounts = calling(Accounts.Accounts);
      const journals = calling(Journals.Journals);
      const recorder = calling(JournalRecorder.JournalRecorder);
      const balances = calling(Balances.Balances);
      const statements = calling(FinancialStatements.FinancialStatements);
      const periods = calling(Periods.Periods);
      return Context.make(Accounts.Accounts, {
        create: (input) => accounts((to) => to.create(input)),
        update: (id, input, revision) => accounts((to) => to.update(id, input, revision)),
        archive: (id, revision) => accounts((to) => to.archive(id, revision)),
        restore: (id, revision) => accounts((to) => to.restore(id, revision)),
        get: (id) => accounts((to) => to.get(id)),
        find: (query, request) => accounts((to) => to.find(query, request)),
      }).pipe(
        Context.add(Journals.Journals, {
          create: (input) => journals((to) => to.create(input)),
          update: (id, input, revision) => journals((to) => to.update(id, input, revision)),
          post: (id, revision) => journals((to) => to.post(id, revision)),
          cancel: (id, revision) => journals((to) => to.cancel(id, revision)),
          reverse: (id, input, revision) => journals((to) => to.reverse(id, input, revision)),
          get: (id) => journals((to) => to.get(id)),
          find: (query, request) => journals((to) => to.find(query, request)),
        }),
        Context.add(JournalRecorder.JournalRecorder, {
          record: (input) => recorder((to) => to.record(input)),
          retract: (input) => recorder((to) => to.retract(input)),
        }),
        Context.add(Balances.Balances, {
          trialBalance: (input) => balances((to) => to.trialBalance(input)),
          activity: (accountId, input) => balances((to) => to.activity(accountId, input)),
          byDimension: (input) => balances((to) => to.byDimension(input)),
        }),
        Context.add(FinancialStatements.FinancialStatements, {
          profitAndLoss: (input) => statements((to) => to.profitAndLoss(input)),
          balanceSheet: (input) => statements((to) => to.balanceSheet(input)),
          cashFlow: (input) => statements((to) => to.cashFlow(input)),
        }),
        Context.add(Periods.Periods, {
          books: periods((to) => to.books),
          year: (input) => periods((to) => to.year(input)),
          waiting: (input) => periods((to) => to.waiting(input)),
          configure: (input, revision) => periods((to) => to.configure(input, revision)),
          close: (input, revision) => periods((to) => to.close(input, revision)),
          reopen: (input, revision) => periods((to) => to.reopen(input, revision)),
          lock: (input, revision) => periods((to) => to.lock(input, revision)),
          unlock: (input, revision) => periods((to) => to.unlock(input, revision)),
          closeYear: (input, revision) => periods((to) => to.closeYear(input, revision)),
          reopenYear: (input, revision) => periods((to) => to.reopenYear(input, revision)),
        }),
      );
    }),
  );
}
