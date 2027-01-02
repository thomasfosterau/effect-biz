/** What `Receivables` does, over its tables. */

import * as AgeingBands from "@thomasfosterau/effect-biz/AgeingBands";
import * as Company from "@thomasfosterau/effect-biz/Company";
import { todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import { Rules } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import type * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ReceivableStore } from "./stores.js";

const serviceOf = (
  store: ReceivableStore["Service"],
  companies: Company.CompanyRepository["Service"],
): Receivables.Implementation => ({
  get: store.get,
  find: store.find,
  ageing: Effect.fnUntraced(function* ({
    asAt: day,
    bands = AgeingBands.standard,
    customerId,
  } = {}) {
    const company = yield* companies.get(yield* Tenancy.currentCompany);
    const asAt = day ?? (yield* todayAt(company));
    const parts = yield* store.parts(
      { companyId: company.id, asAt, bands },
      Option.fromUndefinedOr(customerId),
    );

    return { companyId: company.id, asAt, bands, rows: Rules.rowsOf(parts, bands) };
  }),
  statement: Effect.fnUntraced(function* ({ customerId, from, to: last }) {
    const company = yield* companies.get(yield* Tenancy.currentCompany);
    const to = last ?? (yield* todayAt(company));
    yield* Effect.fromResult(Rules.checkPeriod({ from, to }));
    const period = { companyId: company.id, customerId, from, to };
    const { opening, movements } = yield* store.movements(period);

    return { ...period, accounts: Rules.accountsOf(opening, movements) };
  }),
});

/** What `Receivables` calls. */
export const receivables = Effect.zipWith(ReceivableStore, Company.CompanyRepository, serviceOf);
