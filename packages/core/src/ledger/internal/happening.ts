/** What is posted for the day that it happened. */

import * as Effect from "effect/Effect";
import type * as Company from "../../Company.js";
import type * as DomainEvent from "../../DomainEvent.js";
import { dateAt } from "../../internal/service.js";
import * as Tenancy from "../../Tenancy.js";
import type * as WaitingPostings from "../WaitingPostings.js";

/** An event that is posted for the day that it happened, where its company is. */
export const postedThatDay = <
  T extends string,
  A extends { readonly companyId: Tenancy.CompanyId },
  I,
>(
  companies: Company.CompanyRepository["Service"],
  event: DomainEvent.DomainEvent<T, A, I>,
): WaitingPostings.Posted => ({
  type: event.type,
  // What cannot be told keeps every period from closing.
  dateOf: (envelope) =>
    event.decode(envelope).pipe(
      Effect.flatMap(({ payload }) => companies.get(payload.companyId)),
      Effect.flatMap((company) => dateAt(company, envelope.occurredAt)),
      Tenancy.withTenant(envelope.tenantId),
      Effect.option,
    ),
});
