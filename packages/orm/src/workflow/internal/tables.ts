/** The tables of the approvals and the processes, declared once. */

import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as Delegation from "@thomasfosterau/effect-biz/workflow/Delegation";
import * as Process from "@thomasfosterau/effect-biz/workflow/Process";
import { eq, isNull, sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const declarePolicies = (declare: Tables.Declare) => {
  const policies = declare.entity("approval_policies", ApprovalPolicy.PolicyId, {
    companyId: declare.id(Tenancy.CompanyId),
    documentType: declare.text(Schema.NonEmptyString),
    rules: declare.json(ApprovalPolicy.Rules),
    allowsSelfApproval: declare.boolean(),
  });
  return {
    policies,
    indexes: [
      ...declare.findIndexes(policies, {}),
      // A company has one policy for its documents of a type.
      declare.index(
        policies,
        "document_type_key",
        [policies.tenantId, policies.companyId, policies.documentType],
        { unique: true, where: isNull(policies.archivedAt) },
      ),
    ],
  };
};

const declareRequests = (declare: Tables.Declare) => {
  const { fields } = ApprovalRequest.Request;
  const requests = declare.entity("approval_requests", ApprovalRequest.RequestId, {
    companyId: declare.id(Tenancy.CompanyId),
    document: declare.json(EntityRef.EntityRef),
    attributes: declare.json(ApprovalPolicy.Attributes),
    requestedBy: declare.json(Account.Account),
    requestedAt: declare.timestamp(),
    policyId: declare.id(ApprovalPolicy.PolicyId),
    rule: declare.text(Schema.NonEmptyString),
    allowsSelfApproval: declare.boolean(),
    steps: declare.json(fields.steps),
    currentStep: declare.integer(Schema.Int),
    status: declare.text(ApprovalRequest.Status),
    history: declare.json(fields.history),
  });
  const { tenantId, id, document, requestedBy, requestedAt, status } = requests;
  const about = [sql`${document} ->> 'entityKind'`, sql`${document} ->> 'entityId'`] as const;
  return {
    requests,
    indexes: [
      ...declare.findIndexes(requests, { requestedAt: "timestamp" }),
      // `./stores.ts` asks for these members of the JSON in the same words.
      declare.index(requests, "document_idx", [tenantId, ...about, requestedAt, id]),
      declare.index(requests, "requested_by_idx", [
        tenantId,
        sql`${requestedBy} ->> 'type'`,
        sql`${requestedBy} ->> 'id'`,
        requestedAt,
        id,
      ]),
      // A document waits for one approval at a time.
      declare.index(requests, "pending_key", [tenantId, ...about], {
        unique: true,
        where: eq(status, "pending"),
      }),
    ],
  };
};

/** Whom each pending request waits for now, written with its row. */
const declareWaiting = (declare: Tables.Declare) => {
  const waiting = declare.table("approval_waiting", {
    tenantId: declare.id(Tenancy.TenantId),
    requestId: declare.id(ApprovalRequest.RequestId),
    accountType: declare.text(Schema.String),
    accountId: declare.text(Schema.String),
  });
  const { tenantId, requestId, accountType, accountId } = waiting;
  return {
    waiting,
    indexes: [
      declare.index(waiting, "account_key", [tenantId, accountType, accountId, requestId], {
        unique: true,
      }),
      declare.index(waiting, "request_idx", [tenantId, requestId]),
    ],
  };
};

const declareDelegations = (declare: Tables.Declare) => {
  const delegations = declare.entity("approval_delegations", Delegation.DelegationId, {
    // `from` and `to` are SQL's own words.
    from: declare.json(Account.Account).named("approver"),
    to: declare.json(Account.Account).named("delegate"),
    startsAt: declare.timestamp(),
    endsAt: declare.timestamp().nullable(),
  });
  const { tenantId, id, from, to } = delegations;
  return {
    delegations,
    indexes: [
      ...declare.findIndexes(delegations, { startsAt: "timestamp" }),
      declare.index(delegations, "approver_idx", [
        tenantId,
        sql`${from} ->> 'type'`,
        sql`${from} ->> 'id'`,
        id,
      ]),
      declare.index(delegations, "delegate_idx", [
        tenantId,
        sql`${to} ->> 'type'`,
        sql`${to} ->> 'id'`,
        id,
      ]),
    ],
  };
};

const declareProcesses = (declare: Tables.Declare) => {
  const { fields } = Process.Process;
  const processes = declare.entity("workflow_processes", Process.ProcessId, {
    // It is its workflow's execution id, so it is no UUID.
    id: declare.text(Process.ProcessId).primaryKey(),
    name: declare.text(Schema.NonEmptyString),
    documentId: declare.text(Schema.NonEmptyString),
    companyId: declare.id(Tenancy.CompanyId).nullable(),
    status: declare.text(Process.Status),
    waitingFor: declare.json(fields.waitingFor),
    startedAt: declare.timestamp(),
    endedAt: declare.timestamp().nullable(),
    history: declare.json(fields.history),
  });
  const { tenantId, id, name, documentId, status, startedAt } = processes;
  return {
    processes,
    indexes: [
      ...declare.findIndexes(processes, { startedAt: "timestamp" }),
      declare.index(processes, "document_idx", [tenantId, documentId, startedAt, id]),
      declare.index(processes, "status_idx", [tenantId, status, name, startedAt, id]),
    ],
  };
};

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const { policies, indexes: ofPolicies } = declarePolicies(declare);
  const { requests, indexes: ofRequests } = declareRequests(declare);
  const { waiting, indexes: ofWaiting } = declareWaiting(declare);
  const { delegations, indexes: ofDelegations } = declareDelegations(declare);
  const { processes, indexes: ofProcesses } = declareProcesses(declare);
  return {
    policies,
    requests,
    waiting,
    delegations,
    indexes: [...ofPolicies, ...ofRequests, ...ofWaiting, ...ofDelegations],
    processes,
    processIndexes: ofProcesses,
  };
});

/** What the first version declares, which never changes. */
const first = Effect.map(tables, ({ policies, requests, waiting, delegations, indexes }) => [
  policies,
  requests,
  waiting,
  delegations,
  ...indexes,
]);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "workflow",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_workflow", declared: first },
    {
      id: "0002_create_processes",
      declared: Effect.zipWith(first, tables, (before, { processes, processIndexes }) => [
        ...before,
        processes,
        ...processIndexes,
      ]),
    },
  ],
});
