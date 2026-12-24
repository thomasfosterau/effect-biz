/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Account from "../Account.js";
import * as ApprovalPolicies from "../ApprovalPolicies.js";
import * as ApprovalRequest from "../ApprovalRequest.js";
import * as Approvals from "../Approvals.js";
import * as Delegations from "../Delegations.js";

/** The page of a list with nothing to filter by. */
export const PageRequest = Schema.Struct({
  limit: Schema.optionalKey(Schema.Int),
  cursor: Schema.optionalKey(Page.Cursor),
});

export type PageRequest = typeof PageRequest.Type;

/** What a list of policies may be filtered by. */
export const ListPolicies = Api.listRequest({
  filter: { companyId: Tenancy.CompanyId, documentType: Schema.NonEmptyString },
  range: {},
  sort: [],
});

/** What a list of requests may be filtered and sorted by. */
export const ListRequests = Api.listRequest({
  filter: { companyId: Tenancy.CompanyId, status: ApprovalRequest.Status },
  range: { requestedAt: Schema.DateTimeUtcFromString },
  sort: ["requestedAt"],
});

/** A list of requests, with every condition a caller can write down. */
export const SearchRequests = Schema.Struct({
  ...ListRequests.fields,
  /** The conditions of `ApprovalRequestRepository.RequestQuery`. */
  holding: Schema.optionalKey(
    Schema.Struct({
      document: Schema.optionalKey(EntityRef.EntityRef),
      requestedBy: Schema.optionalKey(Account.Account),
      waitingOn: Schema.optionalKey(Schema.Array(Account.Account)),
    }),
  ),
});

export type SearchRequests = typeof SearchRequests.Type;

/** What a list of delegations may be sorted by. */
export const ListDelegations = Api.listRequest({
  filter: {},
  range: { startsAt: Schema.DateTimeUtcFromString },
  sort: ["startsAt"],
});

/** A list of delegations, with every condition a caller can write down. */
export const SearchDelegations = Schema.Struct({
  ...ListDelegations.fields,
  /** The conditions of `DelegationRepository.DelegationQuery`. */
  holding: Schema.optionalKey(
    Schema.Struct({
      from: Schema.optionalKey(Account.Account),
      to: Schema.optionalKey(Account.Account),
      activeAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
    }),
  ),
});

export type SearchDelegations = typeof SearchDelegations.Type;

/** Runs a call of the policy service as the caller. */
export const withPolicies = <A, E extends BizError.BizError, R>(
  call: (policies: ApprovalPolicies.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(ApprovalPolicies.ApprovalPolicies.use(call));

/** Runs a call of the approvals service as the caller. */
export const withApprovals = <A, E extends BizError.BizError, R>(
  call: (approvals: Approvals.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Approvals.Approvals.use(call));

/** Runs a call of the delegation service as the caller. */
export const withDelegations = <A, E extends BizError.BizError, R>(
  call: (delegations: Delegations.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Delegations.Delegations.use(call));

/** Runs a list of requests. */
export const findRequests = ({ query, page, holding }: SearchRequests) =>
  withApprovals((approvals) => approvals.find({ ...query, ...holding }, page));

/** Runs a list of delegations. */
export const findDelegations = ({ query, page, holding }: SearchDelegations) =>
  withDelegations((delegations) => delegations.find({ ...query, ...holding }, page));
