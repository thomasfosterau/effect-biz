/**
 * What the HTTP and RPC surfaces share: the request of the list, and each
 * call of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Payable from "../Payable.js";
import * as Payables from "../Payables.js";
import * as PaymentBatch from "../PaymentBatch.js";
import * as PaymentBatches from "../PaymentBatches.js";
import * as PayeeAccount from "../PayeeAccount.js";
import * as PayeeAccounts from "../PayeeAccounts.js";

const { fields } = Payable.Payable;

/** What a list of payables may be filtered and sorted by. */
export const ListPayables = Api.listRequest({
  filter: Struct.pick(fields, [
    "companyId",
    "payeeId",
    "kind",
    "entityKind",
    "entityId",
    "currency",
    "status",
  ]),
  range: Struct.pick(fields, ["date", "dueOn"]),
  sort: ["date", "dueOn"],
});

/** Runs a call of `Payables` as the caller. */
export const withPayables = <A, E extends BizError.BizError, R>(
  call: (payables: Payables.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Payables.Payables.use(call));

/** Runs a list of payables. */
export const findPayables = ({ query, page }: typeof ListPayables.Type) =>
  withPayables((payables) => payables.find(query, page));

/** What a list of payees' accounts may be filtered by. */
export const ListPayeeAccounts = Api.listRequest({
  filter: Struct.pick(PayeeAccount.PayeeAccount.fields, [
    "companyId",
    "payeeId",
    "currency",
    "status",
  ]),
  range: {},
  sort: ["currency"],
});

/** Runs a call of `PayeeAccounts` as the caller. */
export const withPayeeAccounts = <A, E extends BizError.BizError, R>(
  call: (accounts: PayeeAccounts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PayeeAccounts.PayeeAccounts.use(call));

/** Runs a list of payees' accounts. */
export const findPayeeAccounts = ({ query, page }: typeof ListPayeeAccounts.Type) =>
  withPayeeAccounts((accounts) => accounts.find(query, page));

/** What a list of payment batches may be filtered and sorted by. */
export const ListPaymentBatches = Api.listRequest({
  filter: Struct.pick(PaymentBatch.PaymentBatch.fields, [
    "companyId",
    "number",
    "currency",
    "status",
  ]),
  range: Struct.pick(PaymentBatch.PaymentBatch.fields, ["payOn"]),
  sort: ["number", "payOn"],
});

/** Runs a call of `PaymentBatches` as the caller. */
export const withPaymentBatches = <A, E extends BizError.BizError, R>(
  call: (batches: PaymentBatches.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PaymentBatches.PaymentBatches.use(call));

/** Runs a list of payment batches. */
export const findPaymentBatches = ({ query, page }: typeof ListPaymentBatches.Type) =>
  withPaymentBatches((batches) => batches.find(query, page));
