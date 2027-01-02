/**
 * Sets up a company for Australia: its GST codes and which lines get them, its
 * chart of accounts, and which accounts its modules post to.
 *
 * Each is safe to run again: it leaves what is there, and adds what is not.
 *
 * See {@link setUp} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as BizError from "../BizError.js";
import type * as CrudInternal from "../internal/crud.js";
import { everyPage } from "../internal/service.js";
import type * as Account from "../ledger/Account.js";
import type * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as Accounts from "../ledger/Accounts.js";
import type * as TaxCode from "../tax/TaxCode.js";
import * as TaxCodes from "../tax/TaxCodes.js";
import * as TaxSettings from "../tax/TaxSettings.js";
import * as Tenancy from "../Tenancy.js";
import * as ChartOfAccounts from "./ChartOfAccounts.js";
import * as GstCodes from "./GstCodes.js";

/** What these run under: the company that they set up, and who asks. */
export type Context = CrudInternal.CallContext | Tenancy.CompanyContext;

/** What setting up tax fails with. */
export type TaxError =
  | CrudInternal.CommandError
  | BizError.AlreadyExists
  | BizError.BusinessRuleViolation;

/** What setting up accounts fails with. */
export type AccountsError = TaxError | BizError.Unsupported;

/** Refuses to go on when the company has something else by a code that is wanted. */
const refuseClash = (what: string, clash: Option.Option<{ readonly code: string }>) =>
  Option.match(clash, {
    onNone: () => Effect.void,
    onSome: ({ code }) =>
      Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "au.code-in-use",
          reason: `The company has a ${what} ${code} that is for something else`,
          details: Option.some({ code }),
        }),
      ),
  });

/**
 * Creates the GST codes of `./GstCodes` that the current company lacks, and
 * sets the rules that give them to lines, unless the company has rules of its
 * own. A code of the company's with the same name for another use or kind is
 * `au.code-in-use`, and nothing is set.
 */
export const setUpTax: Effect.Effect<
  void,
  TaxError,
  TaxCodes.TaxCodes | TaxSettings.TaxSettings | Context
> = Effect.gen(function* () {
  const companyId = yield* Tenancy.currentCompany;
  const taxCodes = yield* TaxCodes.TaxCodes;
  const settings = yield* TaxSettings.TaxSettings;
  const found = yield* everyPage((page) =>
    taxCodes.find({ eq: { companyId }, archived: "include" }, page),
  );
  const ownOf = ({ code }: GstCodes.GstCode) =>
    Array.findFirst(found, (own) => own.code.toLowerCase() === code.toLowerCase());
  const wanted: Record.ReadonlyRecord<GstCodes.Name, GstCodes.GstCode> = GstCodes.codes;
  const clash = Array.findFirst(Record.values(wanted), (each) =>
    Option.exists(ownOf(each), ({ use, kind }) => use !== each.use || kind !== each.kind),
  );
  yield* refuseClash("tax code", clash);
  const ids: Record.ReadonlyRecord<GstCodes.Name, TaxCode.TaxCodeId> = yield* Effect.all(
    Record.map(wanted, (each) =>
      Effect.map(
        Option.match(ownOf(each), {
          onNone: () => taxCodes.create(GstCodes.inputOf(each)),
          onSome: (own) => Effect.succeed(own),
        }),
        ({ id }) => id,
      ),
    ),
    { concurrency: 1 },
  );
  const hasRules = Option.exists(yield* settings.get, ({ rules }) =>
    Array.isReadonlyArrayNonEmpty(rules),
  );
  yield* Effect.when(
    settings.configure({
      rules: Array.map(GstCodes.rules, ({ code, ...rule }) => ({ ...rule, taxCodeId: ids[code] })),
    }),
    Effect.succeed(!hasRules),
  );
}).pipe(Effect.withSpan("Starter.setUpTax"));

/** Whether a mapping has a rule for a purpose and its conditions. */
const isSet =
  (rules: ReadonlyArray<AccountMapping.Rule>) =>
  ({ purpose, when = {} }: AccountMapping.RuleInput) =>
    Array.some(rules, (rule) => rule.purpose === purpose && Equal.equals(rule.when, when));

/**
 * Creates the accounts of `./ChartOfAccounts` that the current company lacks,
 * and maps each purpose that has no rule to its account. An account of the
 * company's with the same code and another kind, or that is a group where this
 * has none, is `au.code-in-use`, and nothing is created.
 *
 * With a provider that has no groups, the accounts are in none, and with one
 * that keeps no part of the cash flow statement, none is given.
 */
export const setUpAccounts: Effect.Effect<
  void,
  AccountsError,
  Accounts.Accounts | AccountMappings.AccountMappings | Context
> = Effect.gen(function* () {
  const accounts = yield* Accounts.Accounts;
  const mappings = yield* AccountMappings.AccountMappings;
  const found = yield* everyPage((page) => accounts.find({ archived: "include" }, page));
  const ownOf = (code: string) => Array.findFirst(found, (own) => own.code === code);
  const clash = Array.findFirst(ChartOfAccounts.accounts, ({ code, kind, isGroup = false }) =>
    Option.exists(ownOf(code), (own) => own.kind !== kind || own.isGroup !== isGroup),
  );
  yield* refuseClash("ledger account", clash);
  const chart = yield* Effect.reduce(
    ChartOfAccounts.accounts,
    (): ReadonlyArray<Account.Account> => [],
    (done, { parent, cashFlow, ...input }) => {
      const group = Option.flatMap(Option.fromUndefinedOr(parent), (code) =>
        Array.findFirst(done, (each) => each.code === code),
      );
      const given = { ...input, ...(Option.isSome(group) && { parentId: group.value.id }) };
      const create =
        cashFlow === undefined
          ? accounts.create(given)
          : accounts
              .create({ ...given, cashFlow })
              .pipe(Effect.catchTag("Unsupported", () => accounts.create(given)));
      return Option.match(ownOf(input.code), {
        onSome: (own) => Effect.succeed([...done, own]),
        onNone: () =>
          input.isGroup === true
            ? create.pipe(
                Effect.map((made) => [...done, made]),
                Effect.catchTag("Unsupported", () => Effect.succeed(done)),
              )
            : Effect.map(create, (made) => [...done, made]),
      });
    },
  );
  const { rules } = yield* mappings.mapping;
  const missing = Array.filter(
    ChartOfAccounts.rulesFor(Array.filter(chart, ({ isArchived }) => !isArchived)),
    (rule) => !isSet(rules)(rule),
  );
  if (Array.isReadonlyArrayNonEmpty(missing)) yield* mappings.set({ rules: missing });
}).pipe(Effect.withSpan("Starter.setUpAccounts"));

/**
 * Sets up the current company's tax and its accounts: {@link setUpTax} and
 * {@link setUpAccounts}.
 *
 * The caller has to be allowed to do `tax-code:list`, `tax-code:create`,
 * `tax-settings:read`, `tax-settings:configure`, `ledger-account:list`,
 * `ledger-account:read`, `ledger-account:create`, `account-mapping:read` and
 * `account-mapping:change`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Starter from "@thomasfosterau/effect-biz/au/Starter";
 * import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
 *
 * // Then ask whether anything that the host's modules post to has no account.
 * export const start = Starter.setUp.pipe(
 *   Effect.andThen(AccountMappings.AccountMappings.use((mappings) => mappings.readiness())),
 * );
 *
 * console.log(Effect.isEffect(start)); // true
 * ```
 */
export const setUp: Effect.Effect<
  void,
  AccountsError,
  | TaxCodes.TaxCodes
  | TaxSettings.TaxSettings
  | Accounts.Accounts
  | AccountMappings.AccountMappings
  | Context
> = Effect.andThen(setUpTax, setUpAccounts);
