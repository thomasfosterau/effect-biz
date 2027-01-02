/** The chart of accounts, over the repositories. */

import {
  documents,
  everyPage,
  happened,
  patched,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountEvent from "@thomasfosterau/effect-biz/ledger/AccountEvent";
import type * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import { loader, revisionOf, sortOf } from "./rows.js";
import type { Stores } from "./stores.js";
import { AccountRow, AccountRowId } from "./tables.js";

/** Whether an id is one that this store gave. */
export const isOwn = Schema.is(AccountRowId);

/** An account, from its row. */
export const accountOf = (row: AccountRow): Account.Account =>
  new Account.Account({
    ...Struct.omit(row, ["audit"]),
    isArchived: Audit.isArchived(row),
    revision: Option.some(revisionOf(row)),
  });

/** Every account of a company, archived ones too. */
export const chartIn =
  ({ find }: Pick<Stores["accounts"], "find">) =>
  (companyId: Tenancy.CompanyId) =>
    everyPage((page) => find({ eq: { companyId }, archived: "include" }, page)).pipe(
      Effect.catchTag("ValidationError", Effect.die),
      Effect.map(Array.map(accountOf)),
    );

/** What `Accounts` calls. */
export const accounts = ({
  accounts: repository,
  journals,
}: Stores): Effect.Effect<
  Accounts.Implementation,
  never,
  Company.CompanyRepository | UnitOfWork.UnitOfWork | EventRecorder.EventRecorder | Id.IdGenerator
> =>
  Effect.map(
    Effect.all(
      {
        companies: Effect.service(Company.CompanyRepository),
        unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
        recorder: Effect.service(EventRecorder.EventRecorder),
        ids: Effect.service(Id.IdGenerator),
      },
      { concurrency: 1 },
    ),
    ({ companies, unitOfWork, recorder, ids }) => {
      const store = documents<AccountRow, Account.AccountId>(Account.ENTITY, repository, recorder);
      const load = loader(Account.ENTITY, repository, isOwn);

      const allOf = chartIn(repository);

      const check = (row: AccountRow) =>
        Effect.flatMap(allOf(row.companyId), (all) =>
          Effect.fromResult(Rules.checkAccount(row, all)),
        );

      return {
        comparesRevisions: true,
        create: Effect.fnUntraced(function* (input) {
          const companyId = yield* Tenancy.currentCompany;
          const id = yield* Effect.provideService(Id.generate(AccountRowId), Id.IdGenerator, ids);
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              yield* companies.get(companyId);
              const next = new AccountRow({
                id,
                companyId,
                code: input.code,
                name: input.name,
                kind: input.kind,
                parentId: Option.fromUndefinedOr(input.parentId),
                isGroup: input.isGroup ?? false,
                isControl: input.isControl ?? false,
                cashFlow: Option.fromUndefinedOr(input.cashFlow),
                description: Option.fromUndefinedOr(input.description),
                audit: yield* Audit.created,
              });
              yield* check(next);

              const events = [happened(AccountEvent.Created, AccountEvent.payloadOf(next))];
              return accountOf(yield* store.insert({ next, events }));
            }),
          );
        }),
        update: Effect.fnUntraced(function* (id, input, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              const row = yield* load(companyId, id, revision);
              const next = new AccountRow(patched(row, input));
              yield* check(next);

              const events = [happened(AccountEvent.Updated, AccountEvent.payloadOf(next))];
              return accountOf(yield* store.save(row, { next, events }));
            }),
          );
        }),
        archive: Effect.fnUntraced(function* (id, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              const row = yield* load(companyId, id, revision);
              const totals = yield* journals.totals({ companyId, accountId: id });
              const posted = Array.reduce(totals, Rules.nothing, Rules.plus);
              yield* Effect.fromResult(Rules.checkArchiving(row, yield* allOf(companyId), posted));
              const stored = yield* repository.archive(id, row.audit.version);
              yield* store.record(stored, [
                happened(AccountEvent.Archived, AccountEvent.payloadOf(stored)),
              ]);

              return accountOf(stored);
            }),
          );
        }),
        restore: Effect.fnUntraced(function* (id, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              const row = yield* load(companyId, id, revision);
              yield* check(row);
              const stored = yield* repository.restore(id, row.audit.version);
              yield* store.record(stored, [
                happened(AccountEvent.Restored, AccountEvent.payloadOf(stored)),
              ]);

              return accountOf(stored);
            }),
          );
        }),
        get: Effect.fnUntraced(function* (id) {
          const companyId = yield* Tenancy.currentCompany;

          return accountOf(
            yield* load(companyId, id).pipe(Effect.catchTag("ConcurrencyConflict", Effect.die)),
          );
        }),
        find: Effect.fnUntraced(function* (query, request) {
          const companyId = yield* Tenancy.currentCompany;
          const page = yield* repository.find(
            { ...query, eq: { ...query.eq, companyId }, sort: sortOf(query.sort) },
            request,
          );

          return { ...page, items: Array.map(page.items, accountOf) };
        }),
      };
    },
  );
