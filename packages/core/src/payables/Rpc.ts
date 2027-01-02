/**
 * Payables, payees' accounts and payment batches over `effect/rpc`: the same
 * commands and queries as over HTTP.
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
import * as BankFiles from "./BankFiles.js";
import * as Internal from "./internal/api.js";
import * as Payable from "./Payable.js";
import * as PaymentBatch from "./PaymentBatch.js";
import * as PayeeAccount from "./PayeeAccount.js";

const error = Api.Errors;

const success = Payable.Payable;

const id = Payable.PayableId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const account = { id: PayeeAccount.PayeeAccountId };

const batch = { id: Payable.PaymentBatchId };

/** The commands and queries of `Payables`, `PayeeAccounts` and `PaymentBatches`. */
export const PayableRpcs = RpcGroup.make(
  Rpc.make("payable.get", { payload: { id }, success, error }),
  Rpc.make("payable.list", {
    payload: Internal.ListPayables,
    success: Api.page(success),
    error,
  }),
  Rpc.make("payable.hold", {
    payload: { id, reason: Schema.optionalKey(Payable.Text), version },
    success,
    error,
  }),
  Rpc.make("payable.release", { payload: { id, version }, success, error }),
  Rpc.make("payable.ageing", { payload: Ageing.AgeingInput, success: Ageing.Ageing, error }),
  Rpc.make("payee-account.add", {
    payload: PayeeAccount.AddInput,
    success: PayeeAccount.PayeeAccount,
    error,
  }),
  Rpc.make("payee-account.get", { payload: account, success: PayeeAccount.PayeeAccount, error }),
  Rpc.make("payee-account.list", {
    payload: Internal.ListPayeeAccounts,
    success: Api.page(PayeeAccount.PayeeAccount),
    error,
  }),
  Rpc.make("payee-account.verify", {
    payload: { ...account, version },
    success: PayeeAccount.PayeeAccount,
    error,
  }),
  Rpc.make("payee-account.retire", {
    payload: { ...account, version },
    success: PayeeAccount.PayeeAccount,
    error,
  }),
  Rpc.make("payee-account.reveal", {
    payload: account,
    success: Schema.RedactedFromValue(PayeeAccount.Details),
    error,
  }),
  Rpc.make("payment-batch.create", {
    payload: PaymentBatch.CreateInput,
    success: PaymentBatch.PaymentBatch,
    error,
  }),
  Rpc.make("payment-batch.get", { payload: batch, success: PaymentBatch.PaymentBatch, error }),
  Rpc.make("payment-batch.list", {
    payload: Internal.ListPaymentBatches,
    success: Api.page(PaymentBatch.PaymentBatch),
    error,
  }),
  Rpc.make("payment-batch.update", {
    payload: { ...batch, changes: PaymentBatch.UpdateInput, version },
    success: PaymentBatch.PaymentBatch,
    error,
  }),
  Rpc.make("payment-batch.submit", {
    payload: { ...batch, comment: Schema.optionalKey(Payable.Text), version },
    success: PaymentBatch.PaymentBatch,
    error,
  }),
  Rpc.make("payment-batch.revise", {
    payload: { ...batch, version },
    success: PaymentBatch.PaymentBatch,
    error,
  }),
  Rpc.make("payment-batch.cancel", {
    payload: { ...batch, version },
    success: PaymentBatch.PaymentBatch,
    error,
  }),
  Rpc.make("payment-batch.export", {
    payload: { ...batch, version },
    success: BankFiles.BankFile,
    error,
  }),
  Rpc.make("payment-batch.confirm", {
    payload: { ...batch, ...PaymentBatch.ConfirmInput.fields, version },
    success: PaymentBatch.PaymentBatch,
    error,
  }),
  Rpc.make("payment-batch.return-payment", {
    payload: { ...batch, ...PaymentBatch.ReturnInput.fields, version },
    success: PaymentBatch.PaymentBatch,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("payables.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link PayableRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PayablesRpc from "@thomasfosterau/effect-biz/payables/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(PayablesRpc.PayableRpcs).pipe(
 *   Layer.provide(PayablesRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(PayablesRpc.PayableRpcs.requests.has("payables.payable.hold")); // true
 * ```
 */
export const layer = PayableRpcs.toLayer({
  "payables.payable.get": ({ id: at }) => Internal.withPayables((payables) => payables.get(at)),
  "payables.payable.list": Internal.findPayables,
  "payables.payable.hold": ({ id: at, reason, version: read }) =>
    Internal.withPayables((payables) => payables.hold(at, reason, read)),
  "payables.payable.release": ({ id: at, version: read }) =>
    Internal.withPayables((payables) => payables.release(at, read)),
  "payables.payable.ageing": (input) => Internal.withPayables((payables) => payables.ageing(input)),
  "payables.payee-account.add": (input) =>
    Internal.withPayeeAccounts((accounts) => accounts.add(input)),
  "payables.payee-account.get": ({ id: at }) =>
    Internal.withPayeeAccounts((accounts) => accounts.get(at)),
  "payables.payee-account.list": Internal.findPayeeAccounts,
  "payables.payee-account.verify": ({ id: at, version: read }) =>
    Internal.withPayeeAccounts((accounts) => accounts.verify(at, read)),
  "payables.payee-account.retire": ({ id: at, version: read }) =>
    Internal.withPayeeAccounts((accounts) => accounts.retire(at, read)),
  "payables.payee-account.reveal": ({ id: at }) =>
    Internal.withPayeeAccounts((accounts) => accounts.reveal(at)),
  "payables.payment-batch.create": (input) =>
    Internal.withPaymentBatches((batches) => batches.create(input)),
  "payables.payment-batch.get": ({ id: at }) =>
    Internal.withPaymentBatches((batches) => batches.get(at)),
  "payables.payment-batch.list": Internal.findPaymentBatches,
  "payables.payment-batch.update": ({ id: at, changes, version: read }) =>
    Internal.withPaymentBatches((batches) => batches.update(at, changes, read)),
  "payables.payment-batch.submit": ({ id: at, comment, version: read }) =>
    Internal.withPaymentBatches((batches) => batches.submit(at, comment, read)),
  "payables.payment-batch.revise": ({ id: at, version: read }) =>
    Internal.withPaymentBatches((batches) => batches.revise(at, read)),
  "payables.payment-batch.cancel": ({ id: at, version: read }) =>
    Internal.withPaymentBatches((batches) => batches.cancel(at, read)),
  "payables.payment-batch.export": ({ id: at, version: read }) =>
    Internal.withPaymentBatches((batches) => batches.export(at, read)),
  "payables.payment-batch.confirm": ({ id: at, version: read, ...input }) =>
    Internal.withPaymentBatches((batches) => batches.confirm(at, input, read)),
  "payables.payment-batch.return-payment": ({ id: at, version: read, ...input }) =>
    Internal.withPaymentBatches((batches) => batches.returnPayment(at, input, read)),
});
