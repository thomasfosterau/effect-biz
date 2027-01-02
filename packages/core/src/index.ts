/**
 * The foundation of effect-biz: the identifiers, tenancy context, error
 * channel, domain events and repository conventions every domain module builds
 * on. The domain modules (`./party`, `./crm`, …) are not here: each
 * is imported by its own path.
 *
 * Each module is also its own subpath. `./Authorization` (optional effect-auth
 * peer), `./JsonApi` (optional effect-jsonapi peer), `./Provider` (effect-auth too), `./Testing` and
 * `./PaymentsInternal` are subpath-only.
 * See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * ```ts
 * import { name } from "@thomasfosterau/effect-biz";
 *
 * console.log(name); // "@thomasfosterau/effect-biz"
 * ```
 */
export const name = "@thomasfosterau/effect-biz";

export * as Actor from "./Actor.js";
export * as Address from "./Address.js";
export * as AgeingBands from "./AgeingBands.js";
export * as Api from "./Api.js";
export * as Attachments from "./Attachments.js";
export * as Audit from "./Audit.js";
export * as AuditTrail from "./AuditTrail.js";
export * as BizError from "./BizError.js";
export * as BlobStore from "./BlobStore.js";
export * as CalendarDate from "./CalendarDate.js";
export * as CloudEvent from "./CloudEvent.js";
export * as Company from "./Company.js";
export * as Country from "./Country.js";
export * as Currency from "./Currency.js";
export * as Decimal from "./Decimal.js";
export * as Dispatcher from "./Dispatcher.js";
export * as DimensionSet from "./DimensionSet.js";
export * as Document from "./Document.js";
export * as DocumentDimensions from "./DocumentDimensions.js";
export * as DocumentNumber from "./DocumentNumber.js";
export * as DomainEvent from "./DomainEvent.js";
export * as Encryption from "./Encryption.js";
export * as Entity from "./Entity.js";
export * as EntityRef from "./EntityRef.js";
export * as EventConsumer from "./EventConsumer.js";
export * as EventPublisher from "./EventPublisher.js";
export * as EventRecorder from "./EventRecorder.js";
export * as ExchangeRate from "./ExchangeRate.js";
export * as Extension from "./Extension.js";
export * as Forwarding from "./Forwarding.js";
export * as HolidayCalendar from "./HolidayCalendar.js";
export * as Id from "./Id.js";
export * as Identifier from "./Identifier.js";
export * as Localisation from "./Localisation.js";
export * as Memory from "./Memory.js";
export * as Money from "./Money.js";
export * as Notes from "./Notes.js";
export * as NumberSequence from "./NumberSequence.js";
export * as Outbox from "./Outbox.js";
export * as Page from "./Page.js";
export * as Payments from "./Payments.js";
export * as Percentage from "./Percentage.js";
export * as PersonalData from "./PersonalData.js";
export * as Quantity from "./Quantity.js";
export * as Query from "./Query.js";
export * as Rate from "./Rate.js";
export * as Report from "./Report.js";
export * as Repository from "./Repository.js";
export * as Retention from "./Retention.js";
export * as Revision from "./Revision.js";
export * as Rounding from "./Rounding.js";
export * as SecretStore from "./SecretStore.js";
export * as Subscriber from "./Subscriber.js";
export * as Tenancy from "./Tenancy.js";
export * as UnitOfWork from "./UnitOfWork.js";
export * as WebhookInbox from "./WebhookInbox.js";
export * as WebhookSignature from "./WebhookSignature.js";
