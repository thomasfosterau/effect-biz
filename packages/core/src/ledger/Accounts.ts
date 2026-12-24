/**
 * The account service: a company's chart of accounts.
 *
 * Accounts are a tree of groups, each of one kind. An account is archived
 * once nothing is left in it.
 *
 * See {@link Accounts} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Company from "../Company.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  crud,
  patched,
  toolkit,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { everyPage, refuseIf, validated } from "../internal/service.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";
import * as AccountEvent from "./AccountEvent.js";
import * as AccountRepository from "./AccountRepository.js";
import { violation } from "./internal/entries.js";
import * as JournalRepository from "./JournalRepository.js";

/** What a caller may do with accounts. */
export type { Verb };

/** The actions this service authorises, on `LedgerAccount::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ledger-account", Verb> = Authorization.catalogue({
  resource: "ledger-account",
  entityType: Account.ENTITY,
  verbs,
});

/** What a command on an account fails with. */
export type ChangeError = CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation;

/** What a command on an account gives. */
type Changed = Effect.Effect<Account.Account, ChangeError, CallContext>;

/** The account service's shape. */
export interface Service extends Omit<Crud<Account.Account, Account.AccountId>, "archive"> {
  /**
   * Creates an account of the current company. A code that another of the
   * company's has is `AlreadyExists`.
   */
  readonly create: (
    input: Account.CreateInput,
  ) => Effect.Effect<Account.Account, ChangeError, CallContext | Tenancy.CompanyContext>;
  /** Changes an account, but neither its kind nor whether it is a group. */
  readonly update: (id: Account.AccountId, input: Account.UpdateInput, version?: number) => Changed;
  /**
   * Archives an account that comes to nothing, or a group with nothing active
   * in it. What was posted to it stays, and stays in the reports.
   */
  readonly archive: (
    id: Account.AccountId,
    version?: number,
  ) => Effect.Effect<Account.Account, CommandError | BizError.BusinessRuleViolation, CallContext>;
}

/**
 * The {@link Accounts} service.
 *
 * @example
 * ```ts
 * import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
 *
 * console.log(Accounts.actions.action("create")); // "ledger-account:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Accounts extends Context.Service<Accounts, Service>()(
  "@effect-biz/ledger/Accounts/Accounts",
) {}

const dependencies = Effect.all(
  {
    repository: AccountRepository.AccountRepository,
    journals: JournalRepository.JournalRepository,
    companies: Company.CompanyRepository,
    tools: toolkit,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  journals,
  companies,
  tools,
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: Account.ENTITY,
    actions,
    repository,
    events: AccountEvent,
    payload: AccountEvent.payloadOf,
  });

  const allOf = (companyId: Tenancy.CompanyId) =>
    everyPage((page) => repository.find({ eq: { companyId }, archived: "include" }, page)).pipe(
      Effect.catchTag("ValidationError", Effect.die),
    );

  /** Refuses what no account of the company may be. */
  const check = Effect.fnUntraced(function* ({
    id,
    companyId,
    code,
    kind,
    parentId,
  }: Account.Account) {
    const all = yield* allOf(companyId);
    const isTaken = Arr.some(
      all,
      (each) => each.id !== id && Str.toLowerCase(each.code) === Str.toLowerCase(code),
    );
    yield* refuseIf(
      isTaken,
      () => new BizError.AlreadyExists({ entity: Account.ENTITY, key: code }),
    );
    if (Option.isNone(parentId)) return;
    const details = { accountId: id, parentId: parentId.value };
    const parent = yield* Effect.fromOption(
      Arr.findFirst(all, (each) => each.id === parentId.value),
      () => violation("unknown-account", "The company has no such account", details),
    );
    yield* refuseIf(!parent.isGroup, () =>
      violation("not-a-group", "An account is only in a group", details),
    );
    yield* refuseIf(Audit.isArchived(parent), () =>
      violation("account-archived", "Nothing is put in an archived group", details),
    );
    yield* refuseIf(parent.kind !== kind, () =>
      violation("other-kind", "An account is of the kind of its group", details),
    );
    yield* refuseIf(Account.isWithin(all, parent.id, id), () =>
      violation("account-within-itself", "A group is not within itself", details),
    );
  });

  return {
    ...common,
    create: Effect.fn("Accounts.create")(function* (raw) {
      const input = yield* validated(Account.CreateInput, raw);
      yield* authorize("create", "*");
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Account.AccountId);
      return yield* transact(
        Effect.gen(function* () {
          yield* companies.get(companyId);
          const { isGroup = false, isControl = false } = input;
          yield* refuseIf(isGroup && isControl, () =>
            violation("group-is-not-control", "Nothing posts to a group, so no module keeps it"),
          );
          const account = new Account.Account({
            id,
            companyId,
            code: input.code,
            name: input.name,
            kind: input.kind,
            parentId: Option.fromUndefinedOr(input.parentId),
            isGroup,
            isControl,
            description: Option.fromUndefinedOr(input.description),
            audit: yield* Audit.created,
          });
          yield* check(account);
          return yield* insert(account);
        }),
      );
    }),
    update: Effect.fn("Accounts.update")(function* (id, raw, version) {
      const input = yield* validated(Account.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(
        id,
        Option.fromUndefinedOr(version),
        Effect.fnUntraced(function* (account) {
          const next = new Account.Account(patched(account, input));
          yield* refuseIf(next.isGroup && next.isControl, () =>
            violation("group-is-not-control", "Nothing posts to a group, so no module keeps it"),
          );
          yield* check(next);
          return next;
        }),
      );
    }),
    archive: Effect.fn("Accounts.archive")(function* (id, version) {
      yield* authorize("archive", id);
      return yield* transact(
        Effect.gen(function* () {
          const { companyId } = yield* repository.get(id);
          const all = yield* allOf(companyId);
          const hasMembers = Arr.some(
            all,
            (each) => Option.contains(each.parentId, id) && !Audit.isArchived(each),
          );
          yield* refuseIf(hasMembers, () =>
            violation("group-not-empty", "There are accounts in the group still", {
              accountId: id,
            }),
          );
          const totals = yield* journals.totals({ companyId, accountIds: [id] });
          yield* refuseIf(
            Arr.some(totals, ({ debit, credit }) => debit !== credit),
            () =>
              violation("account-has-balance", "There is something left in the account", {
                accountId: id,
              }),
          );
          return yield* common.archive(id, version);
        }),
      );
    }),
  };
};

/** The {@link Accounts} service's layer. */
export const layer: Layer.Layer<
  Accounts,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Accounts, Effect.map(dependencies, serviceOf));
