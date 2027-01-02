/**
 * Receivables, their allocations and customers' payments over `effect/rpc`: the same commands and
 * queries as over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Ageing from "./Ageing.js";
import * as Allocation from "./Allocation.js";
import * as CustomerPayment from "./CustomerPayment.js";
import * as Internal from "./internal/api.js";
import * as Receivable from "./Receivable.js";
import * as Statement from "./Statement.js";

const error = Api.Errors;

/** The commands and queries of `Receivables`, `Allocations` and `CustomerPayments`. */
export const ReceivableRpcs = RpcGroup.make(
  Rpc.make("receivable.get", {
    payload: { id: Receivable.ReceivableId },
    success: Receivable.Receivable,
    error,
  }),
  Rpc.make("receivable.list", {
    payload: Internal.ListReceivables,
    success: Api.page(Receivable.Receivable),
    error,
  }),
  Rpc.make("receivable.ageing", { payload: Ageing.AgeingInput, success: Ageing.Ageing, error }),
  Rpc.make("receivable.statement", {
    payload: Statement.StatementInput,
    success: Statement.Statement,
    error,
  }),
  Rpc.make("allocation.create", {
    payload: Allocation.CreateInput,
    success: Allocation.Allocation,
    error,
  }),
  Rpc.make("allocation.get", {
    payload: { id: Allocation.AllocationId },
    success: Allocation.Allocation,
    error,
  }),
  Rpc.make("allocation.list", {
    payload: Internal.ListAllocations,
    success: Api.page(Allocation.Allocation),
    error,
  }),
  Rpc.make("allocation.undo", {
    payload: {
      id: Allocation.AllocationId,
      ...Allocation.UndoInput.fields,
      // The version the caller read, or none to undo it whatever is stored.
      version: Schema.optionalKey(Audit.Version),
    },
    success: Allocation.Allocation,
    error,
  }),
  Rpc.make("customer-payment.record", {
    payload: CustomerPayment.RecordInput,
    success: CustomerPayment.CustomerPayment,
    error,
  }),
  Rpc.make("customer-payment.refund", {
    payload: CustomerPayment.RecordInput,
    success: CustomerPayment.CustomerPayment,
    error,
  }),
  Rpc.make("customer-payment.get", {
    payload: { id: CustomerPayment.CustomerPaymentId },
    success: CustomerPayment.CustomerPayment,
    error,
  }),
  Rpc.make("customer-payment.list", {
    payload: Internal.ListCustomerPayments,
    success: Api.page(CustomerPayment.CustomerPayment),
    error,
  }),
  Rpc.make("customer-payment.void", {
    payload: {
      id: CustomerPayment.CustomerPaymentId,
      ...CustomerPayment.VoidInput.fields,
      // The version the caller read, or none to void it whatever is stored.
      version: Schema.optionalKey(Audit.Version),
    },
    success: CustomerPayment.CustomerPayment,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("receivables.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link ReceivableRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ReceivablesRpc from "@thomasfosterau/effect-biz/receivables/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(ReceivablesRpc.ReceivableRpcs).pipe(
 *   Layer.provide(ReceivablesRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ReceivablesRpc.ReceivableRpcs.requests.has("receivables.allocation.undo")); // true
 * ```
 */
export const layer = ReceivableRpcs.toLayer({
  "receivables.receivable.get": ({ id }) =>
    Internal.withReceivables((receivables) => receivables.get(id)),
  "receivables.receivable.list": Internal.findReceivables,
  "receivables.receivable.ageing": (input) =>
    Internal.withReceivables((receivables) => receivables.ageing(input)),
  "receivables.receivable.statement": (input) =>
    Internal.withReceivables((receivables) => receivables.statement(input)),
  "receivables.allocation.create": (input) =>
    Internal.withAllocations((allocations) => allocations.create(input)),
  "receivables.allocation.get": ({ id }) =>
    Internal.withAllocations((allocations) => allocations.get(id)),
  "receivables.allocation.list": Internal.findAllocations,
  "receivables.allocation.undo": ({ id, version, ...input }) =>
    Internal.withAllocations((allocations) => allocations.undo(id, input, version)),
  "receivables.customer-payment.record": (input) =>
    Internal.withPayments((payments) => payments.record(input)),
  "receivables.customer-payment.refund": (input) =>
    Internal.withPayments((payments) => payments.refund(input)),
  "receivables.customer-payment.get": ({ id }) =>
    Internal.withPayments((payments) => payments.get(id)),
  "receivables.customer-payment.list": Internal.findPayments,
  "receivables.customer-payment.void": ({ id, version, ...input }) =>
    Internal.withPayments((payments) => payments.void(id, input, version)),
});
