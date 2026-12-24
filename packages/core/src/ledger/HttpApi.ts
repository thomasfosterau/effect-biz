/**
 * The ledger over JSON:API: the chart of accounts, the journals, and what
 * they come to. What only modules may do, `Journals.record` and `retract`,
 * is not served.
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
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Account from "./Account.js";
import type * as Accounts from "./Accounts.js";
import * as Balance from "./Balance.js";
import type * as Balances from "./Balances.js";
import * as Internal from "./internal/api.js";
import * as Journal from "./Journal.js";
import type * as Journals from "./Journals.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: accountFields } = Account.Account;

const AccountResource = Resource.make("ledger-accounts", {
  id: Account.AccountId,
  attributes: {
    ...Struct.omit(accountFields, ["id", "audit"]),
    companyId: accountFields.companyId.pipe(equality),
    code: accountFields.code.pipe(equality),
    kind: accountFields.kind.pipe(equality),
    isGroup: accountFields.isGroup.pipe(equality),
    isControl: accountFields.isControl.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const accountOf = (each: Account.Account) => ({
  type: "ledger-accounts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: journalFields } = Journal.Journal;

const JournalResource = Resource.make("journals", {
  id: Journal.JournalId,
  attributes: {
    ...Struct.omit(journalFields, ["id", "audit"]),
    companyId: journalFields.companyId.pipe(equality),
    status: journalFields.status.pipe(equality),
    date: journalFields.date.pipe(range),
  },
  meta: JsonApi.Meta,
});

const journalOf = (each: Journal.Journal) => ({
  type: "journals" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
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

/** The payload that updates a resource, with the version it was read at. */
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
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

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
] as const;

/** What a command that takes a code is refused with. */
const uniqueErrors = [...ruleErrors, JsonApi.AlreadyExists] as const;

/** What a report is refused with. */
const reportErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.BusinessRuleViolation,
] as const;

/** The commands and queries of `Accounts` and `Balances`, and those of `Journals` that people use. */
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
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(AccountResource, {
      identifier: "account.update",
      payload: updatePayload("ledger-accounts", Account.AccountId, Account.UpdateInput),
      error: uniqueErrors,
    }),
    Endpoint.action(AccountResource, "account.archive", {
      path: "/ledger-accounts/:id/archive",
      payload: JsonApi.VersionPayload,
      success: AccountDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AccountResource, "account.restore", {
      path: "/ledger-accounts/:id/restore",
      payload: JsonApi.VersionPayload,
      success: AccountDocument,
      error: ruleErrors,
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
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(JournalResource, {
      identifier: "journal.update",
      payload: updatePayload("journals", Journal.JournalId, Journal.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(JournalResource, "journal.post", {
      path: "/journals/:id/post",
      payload: JsonApi.VersionPayload,
      success: JournalDocument,
      error: ruleErrors,
    }),
    Endpoint.action(JournalResource, "journal.cancel", {
      path: "/journals/:id/cancel",
      payload: JsonApi.VersionPayload,
      success: JournalDocument,
      error: ruleErrors,
    }),
    Endpoint.action(JournalResource, "journal.reverse", {
      path: "/journals/:id/reverse",
      payload: JsonApi.actionPayload({ ...Journal.ReverseInput.fields, version }),
      idempotency: true,
      success: JournalDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const accountDocument = Effect.map((each: Account.Account) => Handlers.data(accountOf(each)));
const journalDocument = Effect.map((each: Journal.Journal) => Handlers.data(journalOf(each)));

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
  Accounts.Accounts | Journals.Journals | Balances.Balances | Api.CallerServices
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
      Internal.withAccounts((accounts) =>
        accounts.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(accountDocument),
  "account.archive": ({ params, payload: { meta } }) =>
    Internal.withAccounts((accounts) => accounts.archive(params.id, meta.version)).pipe(
      accountDocument,
    ),
  "account.restore": ({ params, payload: { meta } }) =>
    Internal.withAccounts((accounts) => accounts.restore(params.id, meta.version)).pipe(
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
      Internal.withJournals((journals) =>
        journals.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(journalDocument),
  "journal.post": ({ params, payload: { meta } }) =>
    Internal.withJournals((journals) => journals.post(params.id, meta.version)).pipe(
      journalDocument,
    ),
  "journal.cancel": ({ params, payload: { meta } }) =>
    Internal.withJournals((journals) => journals.cancel(params.id, meta.version)).pipe(
      journalDocument,
    ),
  "journal.reverse": ({ params, payload: { meta } }) =>
    Internal.withJournals((journals) =>
      journals.reverse(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(journalDocument),
};
