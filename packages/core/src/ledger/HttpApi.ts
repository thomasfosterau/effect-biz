/**
 * The ledger over JSON:API: the chart of accounts, the journals, what they
 * come to, which periods are closed, and which accounts modules post to, for
 * the current company. What only modules may do, `JournalRecorder`, is not served.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link ledgerHandlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Account from "./Account.js";
import * as AccountMapping from "./AccountMapping.js";
import type * as AccountMappings from "./AccountMappings.js";
import type * as Accounts from "./Accounts.js";
import * as Balance from "./Balance.js";
import type * as Balances from "./Balances.js";
import * as FinancialStatement from "./FinancialStatement.js";
import type * as FinancialStatements from "./FinancialStatements.js";
import * as Internal from "./internal/api.js";
import * as Journal from "./Journal.js";
import type * as Journals from "./Journals.js";
import * as Period from "./Period.js";
import type * as Periods from "./Periods.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: accountFields } = Account.Account;

const { revision } = accountFields;

/** The state a resource was read at; `null` where the provider does not compare them. */
const RevisionMeta = Schema.Struct({ revision });

/** The payload of an action that changes a resource: the revision it was read at, from its `meta`. */
const RevisionPayload = Schema.Struct({ meta: RevisionMeta });

const AccountResource = Resource.make("ledger-accounts", {
  id: Account.AccountId,
  attributes: {
    ...Struct.omit(accountFields, ["id", "revision"]),
    code: accountFields.code.pipe(equality),
    kind: accountFields.kind.pipe(equality),
    isGroup: accountFields.isGroup.pipe(equality),
    isControl: accountFields.isControl.pipe(equality),
  },
  meta: RevisionMeta,
});

const accountOf = (each: Account.Account) => ({
  type: "ledger-accounts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "revision"]),
  meta: Struct.pick(each, ["revision"]),
});

const { fields: journalFields } = Journal.Journal;

const JournalResource = Resource.make("journals", {
  id: Journal.JournalId,
  attributes: {
    ...Struct.omit(journalFields, ["id", "revision"]),
    status: journalFields.status.pipe(equality),
    date: journalFields.date.pipe(range),
  },
  meta: RevisionMeta,
});

const journalOf = (each: Journal.Journal) => ({
  type: "journals" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "revision"]),
  meta: Struct.pick(each, ["revision"]),
});

const { fields: booksFields } = Period.Books;

/** What the company has closed, as a list of one. */
const BooksResource = Resource.make("ledger-books", {
  id: booksFields.companyId,
  attributes: Struct.omit(booksFields, ["companyId", "revision"]),
  meta: RevisionMeta,
});

const booksOf = (each: Period.Books) => ({
  type: "ledger-books" as const,
  id: each.companyId,
  attributes: Struct.omit(each, ["companyId", "revision"]),
  meta: Struct.pick(each, ["revision"]),
});

const { fields: mappingFields } = AccountMapping.AccountMapping;

/** Which accounts the company's modules post to, as a list of one. */
const MappingResource = Resource.make("account-mappings", {
  id: mappingFields.companyId,
  attributes: Struct.omit(mappingFields, ["companyId", "revision"]),
  meta: RevisionMeta,
});

const mappingOf = (each: AccountMapping.AccountMapping) => ({
  type: "account-mappings" as const,
  id: each.companyId,
  attributes: Struct.omit(each, ["companyId", "revision"]),
  meta: Struct.pick(each, ["revision"]),
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const AccountDocument = responseOf("LedgerAccountDocument", AccountResource.document());
const JournalDocument = responseOf("JournalDocument", JournalResource.document());
const BooksDocument = responseOf("LedgerBooksDocument", BooksResource.document());
const MappingDocument = responseOf("AccountMappingDocument", MappingResource.document());

/** The payload that updates a resource, with the revision it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: RevisionMeta,
    }),
  });

const { archivedState } = JsonApi.listParameters;

const accountsQuery = JsonApiQuery.schema(AccountResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const journalsQuery = JsonApiQuery.schema(JournalResource, {
  filter: true,
  sort: ["date"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    accountId: Schema.optionalKey(Account.AccountId),
    sourceId: Schema.optionalKey(Schema.NonEmptyString),
    reversesId: Schema.optionalKey(Journal.JournalId),
  },
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
  JsonApi.Unsupported,
] as const;

/** What a command that takes a code is refused with. */
const uniqueErrors = [...ruleErrors, JsonApi.AlreadyExists] as const;

/** What a list is refused with. */
const listErrors = [JsonApi.InvalidQuery, JsonApi.Unsupported] as const;

/** What a report is refused with. */
const reportErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.BusinessRuleViolation,
  JsonApi.Unsupported,
] as const;

/** A command on the company's books. */
const booksCommand = <const Name extends string, const Fields extends Schema.Struct.Fields>(
  name: Name,
  fields: Fields,
) =>
  Endpoint.collectionAction(BooksResource, `books.${name}`, {
    path: `/ledger-books/${name}`,
    payload: JsonApi.actionPayload({ ...fields, revision }),
    success: BooksDocument,
    error: ruleErrors,
  });

/** A command on the company's account mapping. */
const mappingCommand = <const Name extends string, const Fields extends Schema.Struct.Fields>(
  name: Name,
  fields: Fields,
) =>
  Endpoint.collectionAction(MappingResource, `mapping.${name}`, {
    path: `/account-mappings/${name}`,
    payload: JsonApi.actionPayload({ ...fields, revision }),
    success: MappingDocument,
    error: ruleErrors,
  });

/** The commands and queries of `Accounts`, `AccountMappings`, `Balances`, `FinancialStatements`, `Journals` and `Periods`. */
export const LedgerGroup = Group.make("ledger")
  .add(
    Endpoint.create(AccountResource, {
      identifier: "account.create",
      payload: JsonApi.createPayload("ledger-accounts", Account.CreateInput),
      idempotency: true,
      error: uniqueErrors,
    }),
    Endpoint.get(AccountResource, { identifier: "account.get", error: JsonApi.NotFound }),
    Endpoint.list(AccountResource, {
      identifier: "account.list",
      query: accountsQuery,
      error: listErrors,
    }),
    Endpoint.update(AccountResource, {
      identifier: "account.update",
      payload: updatePayload("ledger-accounts", Account.AccountId, Account.UpdateInput),
      error: uniqueErrors,
    }),
    Endpoint.action(AccountResource, "account.archive", {
      path: "/ledger-accounts/:id/archive",
      payload: RevisionPayload,
      success: AccountDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AccountResource, "account.restore", {
      path: "/ledger-accounts/:id/restore",
      payload: RevisionPayload,
      success: AccountDocument,
      error: uniqueErrors,
    }),
    Endpoint.action(AccountResource, "account.activity", {
      path: "/ledger-accounts/:id/activity",
      payload: JsonApi.actionPayload(Balance.ActivityInput.fields),
      success: JsonApi.actionPayload(Balance.Activity.fields),
      error: reportErrors,
    }),
    Endpoint.collectionAction(AccountResource, "account.trial-balance", {
      path: "/ledger-accounts/trial-balance",
      payload: JsonApi.actionPayload(Balance.TrialBalanceInput.fields),
      success: JsonApi.actionPayload(Balance.TrialBalance.fields),
      error: reportErrors,
    }),
    Endpoint.collectionAction(AccountResource, "account.by-dimension", {
      path: "/ledger-accounts/by-dimension",
      payload: JsonApi.actionPayload(Balance.ByDimensionInput.fields),
      success: JsonApi.actionPayload(Balance.ByDimension.fields),
      error: reportErrors,
    }),
    Endpoint.collectionAction(AccountResource, "account.profit-and-loss", {
      path: "/ledger-accounts/profit-and-loss",
      payload: JsonApi.actionPayload(FinancialStatement.ProfitAndLossInput.fields),
      success: JsonApi.actionPayload(FinancialStatement.ProfitAndLoss.fields),
      error: reportErrors,
    }),
    Endpoint.collectionAction(AccountResource, "account.balance-sheet", {
      path: "/ledger-accounts/balance-sheet",
      payload: JsonApi.actionPayload(FinancialStatement.BalanceSheetInput.fields),
      success: JsonApi.actionPayload(FinancialStatement.BalanceSheet.fields),
      error: reportErrors,
    }),
    Endpoint.collectionAction(AccountResource, "account.cash-flow", {
      path: "/ledger-accounts/cash-flow",
      payload: JsonApi.actionPayload(FinancialStatement.CashFlowInput.fields),
      success: JsonApi.actionPayload(FinancialStatement.CashFlowStatement.fields),
      error: reportErrors,
    }),
    Endpoint.create(JournalResource, {
      identifier: "journal.create",
      payload: JsonApi.createPayload("journals", Journal.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(JournalResource, { identifier: "journal.get", error: JsonApi.NotFound }),
    Endpoint.list(JournalResource, {
      identifier: "journal.list",
      query: journalsQuery,
      error: listErrors,
    }),
    Endpoint.update(JournalResource, {
      identifier: "journal.update",
      payload: updatePayload("journals", Journal.JournalId, Journal.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(JournalResource, "journal.post", {
      path: "/journals/:id/post",
      payload: RevisionPayload,
      success: JournalDocument,
      error: ruleErrors,
    }),
    Endpoint.action(JournalResource, "journal.cancel", {
      path: "/journals/:id/cancel",
      payload: RevisionPayload,
      success: JournalDocument,
      error: ruleErrors,
    }),
    Endpoint.action(JournalResource, "journal.reverse", {
      path: "/journals/:id/reverse",
      payload: JsonApi.actionPayload({ ...Journal.ReverseInput.fields, revision }),
      idempotency: true,
      success: JournalDocument,
      error: ruleErrors,
    }),
    Endpoint.list(BooksResource, { identifier: "books.get", error: ruleErrors }),
    Endpoint.collectionAction(BooksResource, "books.year", {
      path: "/ledger-books/year",
      payload: JsonApi.actionPayload(Period.YearInput.fields),
      success: JsonApi.actionPayload(Period.Year.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(BooksResource, "books.waiting", {
      path: "/ledger-books/waiting",
      payload: JsonApi.actionPayload(Period.UpToInput.fields),
      success: JsonApi.actionPayload({ postings: Schema.Array(Period.Waiting) }),
      error: ruleErrors,
    }),
    booksCommand("configure", Period.ConfigureInput.fields),
    booksCommand("close", Period.UpToInput.fields),
    booksCommand("reopen", Period.OnwardInput.fields),
    booksCommand("lock", Period.UpToInput.fields),
    booksCommand("unlock", Period.OnwardInput.fields),
    booksCommand("close-year", Period.EndsOnInput.fields),
    booksCommand("reopen-year", Period.EndsOnInput.fields),
    Endpoint.list(MappingResource, { identifier: "mapping.get", error: ruleErrors }),
    mappingCommand("set", AccountMapping.SetInput.fields),
    mappingCommand("remove", AccountMapping.RemoveInput.fields),
    Endpoint.collectionAction(MappingResource, "mapping.resolve", {
      path: "/account-mappings/resolve",
      payload: JsonApi.actionPayload(AccountMapping.ResolveInput.fields),
      success: JsonApi.actionPayload(AccountMapping.Resolution.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(MappingResource, "mapping.readiness", {
      path: "/account-mappings/readiness",
      payload: JsonApi.actionPayload(AccountMapping.ReadinessInput.fields),
      success: JsonApi.actionPayload(AccountMapping.Readiness.fields),
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** The revision a payload was sent with. */
const at = ({ meta }: { readonly meta: typeof RevisionMeta.Type }) =>
  Option.getOrUndefined(meta.revision);

const accountDocument = Effect.map((each: Account.Account) => Handlers.data(accountOf(each)));
const journalDocument = Effect.map((each: Journal.Journal) => Handlers.data(journalOf(each)));
const booksDocument = Effect.map((each: Period.Books) => Handlers.data(booksOf(each)));
const mappingDocument = Effect.map((each: AccountMapping.AccountMapping) =>
  Handlers.data(mappingOf(each)),
);

/**
 * The handlers of {@link LedgerGroup}. The host implements the group in its
 * own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as LedgerHttpApi from "@thomasfosterau/effect-biz/ledger/HttpApi";
 *
 * // The host's API: its other groups, then the ledger.
 * const HostApi = HttpApi.make("host").add(LedgerHttpApi.LedgerGroup);
 *
 * // Give it the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const LedgerLive = HttpApiBuilder.group(HostApi, "ledger", (handlers) =>
 *   handlers.handleAll(LedgerHttpApi.ledgerHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/journals/{id}/post"]?.post?.operationId); // "ledger.journal.post"
 * ```
 */
export const ledgerHandlers: JsonApi.HandlersOf<
  typeof LedgerGroup,
  | Accounts.Accounts
  | AccountMappings.AccountMappings
  | Journals.Journals
  | Balances.Balances
  | FinancialStatements.FinancialStatements
  | Periods.Periods
  | Api.CallerServices
> = {
  "account.create": ({ payload }) =>
    Internal.withAccounts((accounts) => accounts.create(payload.data.attributes)).pipe(
      accountDocument,
    ),
  "account.get": ({ params }) =>
    Internal.withAccounts((accounts) => accounts.get(params.id)).pipe(accountDocument),
  "account.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListAccounts, query);
      const page = yield* Internal.findAccounts(request);

      return JsonApi.collectionOf(
        page,
        accountOf,
        "/ledger-accounts",
        JsonApiQuery.canonicalPairs(accountsQuery)(query),
      );
    }),
  "account.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withAccounts((accounts) => accounts.update(params.id, data.attributes, at(data))),
    ).pipe(accountDocument),
  "account.archive": ({ params, payload: { meta } }) =>
    Internal.withAccounts((accounts) => accounts.archive(params.id, at({ meta }))).pipe(
      accountDocument,
    ),
  "account.restore": ({ params, payload: { meta } }) =>
    Internal.withAccounts((accounts) => accounts.restore(params.id, at({ meta }))).pipe(
      accountDocument,
    ),
  "account.activity": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withBalances((balances) => balances.activity(params.id, meta)),
      (answer) => ({ meta: answer }),
    ),
  "account.trial-balance": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBalances((balances) => balances.trialBalance(meta)),
      (answer) => ({ meta: answer }),
    ),
  "account.by-dimension": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBalances((balances) => balances.byDimension(meta)),
      (answer) => ({ meta: answer }),
    ),
  "account.profit-and-loss": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStatements((statements) => statements.profitAndLoss(meta)),
      (answer) => ({ meta: answer }),
    ),
  "account.balance-sheet": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStatements((statements) => statements.balanceSheet(meta)),
      (answer) => ({ meta: answer }),
    ),
  "account.cash-flow": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStatements((statements) => statements.cashFlow(meta)),
      (answer) => ({ meta: answer }),
    ),
  "journal.create": ({ payload }) =>
    Internal.withJournals((journals) => journals.create(payload.data.attributes)).pipe(
      journalDocument,
    ),
  "journal.get": ({ params }) =>
    Internal.withJournals((journals) => journals.get(params.id)).pipe(journalDocument),
  "journal.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListJournals, query);
      const page = yield* Internal.findJournals({
        ...request,
        holding: {
          ...(query.accountId !== undefined && { accountIds: [query.accountId] }),
          ...(query.sourceId !== undefined && { sourceIds: [query.sourceId] }),
          ...(query.reversesId !== undefined && { reversesIds: [query.reversesId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        journalOf,
        "/journals",
        JsonApiQuery.canonicalPairs(journalsQuery)(query),
      );
    }),
  "journal.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withJournals((journals) => journals.update(params.id, data.attributes, at(data))),
    ).pipe(journalDocument),
  "journal.post": ({ params, payload: { meta } }) =>
    Internal.withJournals((journals) => journals.post(params.id, at({ meta }))).pipe(
      journalDocument,
    ),
  "journal.cancel": ({ params, payload: { meta } }) =>
    Internal.withJournals((journals) => journals.cancel(params.id, at({ meta }))).pipe(
      journalDocument,
    ),
  "journal.reverse": ({ params, payload: { meta } }) =>
    Internal.withJournals((journals) =>
      journals.reverse(params.id, Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(journalDocument),
  "books.get": () =>
    Effect.map(
      Internal.withPeriods((periods) => periods.books),
      (books) => Handlers.collection([booksOf(books)]),
    ),
  "books.year": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withPeriods((periods) => periods.year(meta)),
      (answer) => ({ meta: answer }),
    ),
  "books.waiting": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withPeriods((periods) => periods.waiting(meta)),
      (postings) => ({ meta: { postings } }),
    ),
  "books.configure": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.configure(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "books.close": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.close(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "books.reopen": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.reopen(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "books.lock": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.lock(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "books.unlock": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.unlock(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "books.close-year": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.closeYear(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "books.reopen-year": ({ payload: { meta } }) =>
    Internal.withPeriods((periods) =>
      periods.reopenYear(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(booksDocument),
  "mapping.get": () =>
    Effect.map(
      Internal.withMappings((mappings) => mappings.mapping),
      (mapping) => Handlers.collection([mappingOf(mapping)]),
    ),
  "mapping.set": ({ payload: { meta } }) =>
    Internal.withMappings((mappings) =>
      mappings.set(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(mappingDocument),
  "mapping.remove": ({ payload: { meta } }) =>
    Internal.withMappings((mappings) =>
      mappings.remove(Struct.omit(meta, ["revision"]), at({ meta })),
    ).pipe(mappingDocument),
  "mapping.resolve": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withMappings((mappings) => mappings.resolve(meta)),
      (answer) => ({ meta: answer }),
    ),
  "mapping.readiness": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withMappings((mappings) => mappings.readiness(meta)),
      (answer) => ({ meta: answer }),
    ),
};
