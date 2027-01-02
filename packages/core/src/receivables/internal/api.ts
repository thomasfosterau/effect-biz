/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of the services as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Allocation from "../Allocation.js";
import * as Allocations from "../Allocations.js";
import * as CustomerPayment from "../CustomerPayment.js";
import * as CustomerPayments from "../CustomerPayments.js";
import * as Receivable from "../Receivable.js";
import * as Receivables from "../Receivables.js";

const { fields } = Receivable.Receivable;
const { fields: allocationFields } = Allocation.Allocation;
const { fields: paymentFields } = CustomerPayment.CustomerPayment;

/** What a list of receivables may be filtered and sorted by. */
export const ListReceivables = Api.listRequest({
  filter: Struct.pick(fields, [
    "companyId",
    "customerId",
    "kind",
    "entityKind",
    "entityId",
    "currency",
    "status",
  ]),
  range: Struct.pick(fields, ["date", "dueOn"]),
  sort: ["date", "dueOn"],
});

/** What a list of allocations may be filtered and sorted by. */
export const ListAllocations = Api.listRequest({
  filter: Struct.pick(allocationFields, ["companyId", "owedId", "creditId", "status"]),
  range: Struct.pick(allocationFields, ["on"]),
  sort: ["on"],
});

/** What a list of payments and refunds may be filtered and sorted by. */
export const ListCustomerPayments = Api.listRequest({
  filter: Struct.pick(paymentFields, [
    "companyId",
    "customerId",
    "kind",
    "currency",
    "method",
    "status",
  ]),
  range: Struct.pick(paymentFields, ["date"]),
  sort: ["date"],
});

/** Runs a call of `Receivables` as the caller. */
export const withReceivables = <A, E extends BizError.BizError, R>(
  call: (receivables: Receivables.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Receivables.Receivables.use(call));

/** Runs a call of `Allocations` as the caller. */
export const withAllocations = <A, E extends BizError.BizError, R>(
  call: (allocations: Allocations.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Allocations.Allocations.use(call));

/** Runs a call of `CustomerPayments` as the caller. */
export const withPayments = <A, E extends BizError.BizError, R>(
  call: (payments: CustomerPayments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(CustomerPayments.CustomerPayments.use(call));

/** Runs a list of receivables. */
export const findReceivables = ({ query, page }: typeof ListReceivables.Type) =>
  withReceivables((receivables) => receivables.find(query, page));

/** Runs a list of allocations. */
export const findAllocations = ({ query, page }: typeof ListAllocations.Type) =>
  withAllocations((allocations) => allocations.find(query, page));

/** Runs a list of payments and refunds. */
export const findPayments = ({ query, page }: typeof ListCustomerPayments.Type) =>
  withPayments((payments) => payments.find(query, page));
