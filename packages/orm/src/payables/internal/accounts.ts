/** What `PayeeAccounts` does, over its table. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PayablesSettings from "@thomasfosterau/effect-biz/payables/PayablesSettings";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayeeAccountEvent from "@thomasfosterau/effect-biz/payables/PayeeAccountEvent";
import type * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import { Accounts } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import {
  changer,
  documents,
  expecting,
  happened,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import { PayeeAccountStore } from "./stores.js";

const dependencies = Effect.all(
  {
    accounts: PayeeAccountStore,
    companies: Company.CompanyRepository,
    ids: Id.IdGenerator,
    parties: Parties.Parties,
    recorder: EventRecorder.EventRecorder,
    settings: Effect.service(PayablesSettings.PayablesSettings),
    unitOfWork: UnitOfWork.UnitOfWork,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  accounts,
  companies,
  ids,
  parties,
  recorder,
  settings,
  unitOfWork,
}: Effect.Success<typeof dependencies>): PayeeAccounts.Implementation => {
  const store = documents(PayeeAccount.ENTITY, accounts, recorder);
  const change = changer(store, companies, unitOfWork);

  return {
    add: Effect.fnUntraced(function* (input) {
      const id = yield* Effect.provideService(
        Id.generate(PayeeAccount.PayeeAccountId),
        Id.IdGenerator,
        ids,
      );
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          // A party that was merged is now the one that took its place.
          const { id: payeeId } = yield* parties.get(input.payeeId);
          const audit = yield* Audit.created;
          yield* accounts.keep(id, Accounts.detailsOf(input));
          return yield* store.insert(
            Accounts.added({ ...input, payeeId }, { id, companyId, audit }),
          );
        }),
      );
    }),
    get: accounts.get,
    find: accounts.find,
    verify: (id, version) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(PayeeAccount.ENTITY, current, ["unverified"], "verify");
          return yield* Effect.fromResult(Accounts.verified(current, yield* Audit.stamp, settings));
        }),
      ),
    retire: (id, version) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(PayeeAccount.ENTITY, current, ["unverified", "verified"], "retire");

          return Accounts.retired(current, yield* Audit.stamp);
        }),
      ),
    reveal: (id) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const account = yield* store.load(id);
          yield* store.record(account, [
            happened(PayeeAccountEvent.Revealed, PayeeAccountEvent.payloadOf(account)),
          ]);
          return yield* accounts.detailsOf(id);
        }),
      ),
  };
};

/** What `PayeeAccounts` calls. */
export const payeeAccounts = Effect.map(dependencies, serviceOf);
