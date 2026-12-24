/** What the ledger's services have in common. */

import type * as BizError from "../../BizError.js";
import type * as CrudInternal from "../../internal/crud.js";
import type * as Tenancy from "../../Tenancy.js";

/** What every call runs under. A ledger is a company's, and so is who provides it. */
export type LedgerContext = CrudInternal.CallContext | Tenancy.CompanyContext;

/** What any read fails with. */
export type ReadError = BizError.Forbidden | BizError.Unavailable;

/** What any command on something in the ledger fails with. */
export type LedgerError =
  | CrudInternal.CommandError
  | BizError.BusinessRuleViolation
  | BizError.Unsupported;
