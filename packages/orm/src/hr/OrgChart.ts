/**
 * Tells approvals who manages whom, from the employees of the host's database:
 * the `OrgChart` of `@thomasfosterau/effect-biz/workflow`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import { reporting } from "./internal/reporting.js";
import { HrStores } from "./internal/stores.js";

/** The database, and where the people are. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | Company.CompanyRepository
  | PartyRepository.PartyRepository;

/** The one thing they all are, when there is one. */
const agreed = <A>(all: ReadonlyArray<A>): Option.Option<A> => {
  const [first, ...others] = Array.dedupe(all);
  return Array.isReadonlyArrayEmpty(others) ? Option.fromUndefinedOr(first) : Option.none();
};

/**
 * A failure but for an outage is the data's: a company that is gone, or
 * in no time zone there is. The port has no word for it.
 */
const orOutage = <A, R>(
  effect: Effect.Effect<
    A,
    | BizError.Unavailable
    | BizError.NotFound
    | BizError.ValidationError
    | BizError.BusinessRuleViolation,
    R
  >,
) =>
  Effect.catchTags(effect, {
    NotFound: Effect.die,
    ValidationError: Effect.die,
    BusinessRuleViolation: Effect.die,
  });

const chart = Effect.map(
  Effect.all(
    { stores: HrStores, parties: PartyRepository.PartyRepository, chart: reporting },
    { concurrency: 1 },
  ),
  ({ stores: { departments, employees }, parties, chart: { workingNow, managerOf, headOf } }) => {
    /** The company that is asked about, where the caller acts for one. */
    const company = Effect.map(
      Effect.serviceOption(Tenancy.CompanyContext),
      Option.map(({ companyId }) => companyId),
    );

    /** What an employee signs in with. */
    const accountOf = (employee: Option.Option<Employee.Employee>) =>
      Option.match(employee, {
        onNone: () => Effect.succeedNone,
        onSome: ({ partyId }) =>
          Effect.map(
            PartyRepository.survivorOf(parties, partyId),
            (party): Option.Option<Account.Account> =>
              Audit.isArchived(party) ? Option.none() : Array.head(party.accounts),
          ),
      });

    return OrgChart.OrgChart.of({
      managerOf: (account) =>
        orOutage(
          Effect.gen(function* () {
            const { items } = yield* parties.find({ account }, { limit: 1 });
            const partyIds = Array.map(items, ({ id }) => id);
            if (!Array.isReadonlyArrayNonEmpty(partyIds)) return Option.none();
            const jobs = yield* Effect.flatMap(
              everyPage((page) => employees.find({ in: { partyId: partyIds } }, page)),
              workingNow,
            );
            const inCompany = yield* company;
            const here = Array.filter(jobs, ({ companyId }) =>
              Option.contains(inCompany, companyId),
            );
            const managers = yield* Effect.forEach(
              Array.isReadonlyArrayNonEmpty(here) ? here : jobs,
              (job) => Effect.flatMap(managerOf(job), accountOf),
              { concurrency: 1 },
            );

            // Somebody with two jobs may have two managers, and it is not said which is meant.
            return Option.flatten(agreed(managers));
          }),
        ),
      headOf: (code) =>
        orOutage(
          Effect.gen(function* () {
            const inCompany = yield* company;
            const { items } = yield* departments.find(
              {
                named: code,
                ...(Option.isSome(inCompany) && { eq: { companyId: inCompany.value } }),
              },
              { limit: 2 },
            );
            return yield* Option.match(agreed(Array.map(items, ({ id }) => id)), {
              onNone: () => Effect.succeedNone,
              onSome: (id) => Effect.flatMap(headOf(id), accountOf),
            });
          }),
        ),
    });
  },
);

/**
 * Who manages whom today, by the accounts linked to their parties
 * (`Parties.linkAccount`), as `./Hr`'s `managersOf` says.
 *
 * A department is named by its code. Where the caller acts for a company, as
 * everybody who asks for approval does, it is that company's, and a person
 * with jobs in several answers to their manager there. Nobody is given where
 * the manager or the head has no account, or where it is not clear who is
 * meant: approvals then refuse the step, rather than ask somebody else.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as OrgChart from "@thomasfosterau/effect-biz-orm/hr/OrgChart";
 * import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
 *
 * // Approvals over this chart, in place of `OrgChart.layerEmpty`.
 * export const approvals = Workflow.layer.pipe(Layer.provide(OrgChart.layer));
 *
 * console.log(Layer.isLayer(approvals)); // true
 * ```
 */
export const layer: Layer.Layer<OrgChart.OrgChart, never, Dependencies> = Layer.effect(
  OrgChart.OrgChart,
  chart,
).pipe(Layer.provide(HrStores.layer));
