/** What happens to a payee's account. Nothing here reads or writes. */

import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import type * as PayablesSettings from "../PayablesSettings.js";
import * as PayeeAccount from "../PayeeAccount.js";
import * as PayeeAccountEvent from "../PayeeAccountEvent.js";

type Account = PayeeAccount.PayeeAccount;

type Fields = Omit<ConstructorParameters<typeof PayeeAccount.PayeeAccount>[0], "status">;

const derived = (fields: Fields): Account =>
  new PayeeAccount.PayeeAccount({ ...fields, status: PayeeAccount.statusOf(fields) });

const decided = (next: Account, event: (next: Account) => Happened) => ({
  next,
  events: [event(next)],
});

/** What a payment into a new account needs, as it is kept. */
export const detailsOf = ({
  details,
}: PayeeAccount.AddInput): Redacted.Redacted<PayeeAccount.Details> => {
  const { bank, ...given } = Redacted.value(details);
  return Redacted.make({ ...given, bank: Option.fromUndefinedOr(bank) });
};

/** A new account, which nobody has verified. */
export const added = (
  { details, ...input }: PayeeAccount.AddInput,
  fields: Pick<Fields, "id" | "companyId" | "audit">,
): Decided<Account> => {
  const { scheme, value } = Redacted.value(details).account;
  return decided(
    derived({
      ...input,
      ...fields,
      scheme,
      ending: PayeeAccount.endingOf(value),
      verified: Option.none(),
      retired: Option.none(),
    }),
    (next) => happened(PayeeAccountEvent.Added, PayeeAccountEvent.payloadOf(next)),
  );
};

/** An account that may be paid into, as somebody other than who entered it says that it is right. */
export const verified = (
  account: Account,
  stamp: Audit.Stamp,
  { allowsOwnVerification }: PayablesSettings.Settings,
): Result.Result<Decided<Account>, BizError.BusinessRuleViolation> =>
  !allowsOwnVerification && account.audit.createdBy === stamp.by
    ? Result.fail(
        new BizError.BusinessRuleViolation({
          code: "payables.own-payee-account",
          reason: "Somebody other than who entered an account has to verify it",
          details: Option.some({ payeeAccountId: account.id }),
        }),
      )
    : Result.succeed(
        decided(derived({ ...fieldsOf(account), verified: Option.some(stamp) }), (next) =>
          happened(PayeeAccountEvent.Verified, PayeeAccountEvent.payloadOf(next)),
        ),
      );

/** An account that is not to be paid into any more. */
export const retired = (account: Account, stamp: Audit.Stamp): Decided<Account> =>
  decided(derived({ ...fieldsOf(account), retired: Option.some(stamp) }), (next) =>
    happened(PayeeAccountEvent.Retired, PayeeAccountEvent.payloadOf(next)),
  );
