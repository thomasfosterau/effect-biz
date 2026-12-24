/** The chart of accounts, over the repositories. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Audit from "../../../Audit.js";
import * as Company from "../../../Company.js";
import * as EventRecorder from "../../../EventRecorder.js";
import * as Id from "../../../Id.js";
import { patched } from "../../../internal/crud.js";
import { documents, everyPage, happened } from "../../../internal/service.js";
import * as Tenancy from "../../../Tenancy.js";
import * as UnitOfWork from "../../../UnitOfWork.js";
import * as Account from "../../Account.js";
import * as AccountEvent from "../../AccountEvent.js";
import type * as Accounts from "../../Accounts.js";
import * as Rules from "../../Rules.js";
import * as AccountRepository from "../AccountRepository.js";
import * as JournalRepository from "../JournalRepository.js";
import { loader, revisionOf, sortOf } from "./rows.js";

/** Whether an id is one that this store gave. */
export const isOwn = Schema.is(AccountRepository.RowId);

/** An account, from its row. */
export const accountOf = (row: AccountRepository.Row): Account.Account =>
  new Account.Account({
    ...Struct.omit(row, ["audit"]),
    isArchived: Audit.isArchived(row),
    revision: Option.some(revisionOf(row)),
  });

/** What `Accounts` calls. */
export const accounts: Effect.Effect<
  Accounts.Implementation,
  never,
  | AccountRepository.AccountRepository
  | JournalRepository.JournalRepository
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | EventRecorder.EventRecorder
  | Id.IdGenerator
> = Effect.map(
  Effect.all(
    {
      repository: Effect.service(AccountRepository.AccountRepository),
      journals: Effect.service(JournalRepository.JournalRepository),
      companies: Effect.service(Company.CompanyRepository),
      unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
      recorder: Effect.service(EventRecorder.EventRecorder),
      ids: Effect.service(Id.IdGenerator),
    },
    { concurrency: 1 },
  ),
  ({ repository, journals, companies, unitOfWork, recorder, ids }) => {
    const store = documents<AccountRepository.Row, Account.AccountId>(
      Account.ENTITY,
      repository,
      recorder,
    );
    const load = loader(Account.ENTITY, repository, isOwn);

    const allOf = (companyId: Tenancy.CompanyId) =>
      everyPage((page) => repository.find({ eq: { companyId }, archived: "include" }, page)).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map(Arr.map(accountOf)),
      );

    const check = (row: AccountRepository.Row) =>
      Effect.flatMap(allOf(row.companyId), (all) =>
        Effect.fromResult(Rules.checkAccount(row, all)),
      );

    return {
      comparesRevisions: true,
      create: Effect.fnUntraced(function* (input) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* Effect.provideService(
          Id.generate(AccountRepository.RowId),
          Id.IdGenerator,
          ids,
        );
        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            yield* companies.get(companyId);
            const next = new AccountRepository.Row({
              id,
              companyId,
              code: input.code,
              name: input.name,
              kind: input.kind,
              parentId: Option.fromUndefinedOr(input.parentId),
              isGroup: input.isGroup ?? false,
              isControl: input.isControl ?? false,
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
            const next = new AccountRepository.Row(patched(row, input));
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
            const totals = yield* journals.totals({ companyId, accountIds: [id] });
            const posted = Arr.reduce(totals, Rules.nothing, Rules.plus);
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
        return { ...page, items: Arr.map(page.items, accountOf) };
      }),
    };
  },
);
