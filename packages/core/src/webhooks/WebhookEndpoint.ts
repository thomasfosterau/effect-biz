/**
 * The webhook endpoint model: a URL that a tenant's events are sent to, which
 * events those are, and where its signing secrets are kept.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Forwarding from "../Forwarding.js";
import * as Id from "../Id.js";
import * as SecretStore from "../SecretStore.js";

/** The kind of entity a webhook endpoint is: what errors, events and policies name. */
export const ENTITY = "WebhookEndpoint";

/** The id of a webhook endpoint. */
export const WebhookEndpointId = Id.make("WebhookEndpointId");

/** The id of a webhook endpoint. */
export type WebhookEndpointId = typeof WebhookEndpointId.Type;

/** Where its webhooks are sent. What it may be is `./Destination`'s rule. */
export const Url = Schema.NonEmptyString.check(Schema.isMaxLength(2048));

/** Where its webhooks are sent. */
export type Url = typeof Url.Type;

/** What people call it. */
export const Description = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500));

/** What people call it. */
export type Description = typeof Description.Type;

/** Which events it gets, by type: patterns, in which `*` stands for any text. */
export const Types = Schema.NonEmptyArray(
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
).check(Schema.isMaxLength(100));

/** Which events it gets, by type. */
export type Types = typeof Types.Type;

/**
 * Whether it gets events:
 *
 * - `enabled`: it does;
 * - `disabled`: a person turned it off;
 * - `failing`: it was turned off after its webhooks had failed for too long;
 * - `gone`: it was turned off as it answered that it is gone (410).
 */
export const Status = Schema.Literals(["enabled", "disabled", "failing", "gone"]);

/** Whether it gets events. */
export type Status = typeof Status.Type;

/** Where its signing secrets are in the host's `SecretStore`. */
export const Secrets = Schema.Struct({
  /** The one in use. */
  current: SecretStore.SecretRef,
  /** The one that it replaced, and until when that signs too. */
  previous: Schema.OptionFromNullOr(
    Schema.Struct({ reference: SecretStore.SecretRef, until: Schema.DateTimeUtcFromString }),
  ),
});

/** Where its signing secrets are in the host's `SecretStore`. */
export type Secrets = typeof Secrets.Type;

/** A webhook endpoint. */
export class WebhookEndpoint extends Schema.Class<
  WebhookEndpoint,
  { readonly brand: unique symbol }
>("@effect-biz/webhooks/WebhookEndpoint/WebhookEndpoint")({
  /** Its id. */
  id: WebhookEndpointId,
  /** Where its webhooks are sent. */
  url: Url,
  /** What people call it. */
  description: Description,
  /** Which events it gets. */
  types: Types,
  /** Whether it gets them now. */
  status: Status,
  /** When it was last turned on. What happened before that is never sent to it. */
  enabledAt: Schema.DateTimeUtcFromString,
  /** Where its signing secrets are, without the secrets. */
  secrets: Secrets,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** Whether an endpoint gets events now. */
export const isOn = (endpoint: WebhookEndpoint): boolean =>
  endpoint.status === "enabled" && !Audit.isArchived(endpoint);

/** What decides whether an endpoint wants an event. */
export interface Happening {
  /** The event's type, without its version. */
  readonly type: string;
  /** When it happened. */
  readonly occurredAt: DateTime.Utc;
}

/** Whether an endpoint is to be sent an event: it is on, was on by then, and a pattern matches the type. */
export const wants = (endpoint: WebhookEndpoint, { type, occurredAt }: Happening): boolean =>
  isOn(endpoint) &&
  DateTime.isGreaterThanOrEqualTo(occurredAt, endpoint.enabledAt) &&
  Array.some(endpoint.types, (pattern) => Forwarding.matches(pattern, type));

/** The secrets that sign at a moment: the current one first. */
export const signingAt = (
  { current, previous }: Secrets,
  moment: DateTime.DateTime,
): Array.NonEmptyReadonlyArray<SecretStore.SecretRef> => [
  current,
  ...Option.toArray(
    Option.map(
      Option.filter(previous, ({ until }) => DateTime.isLessThan(moment, until)),
      ({ reference }) => reference,
    ),
  ),
];

/** What a new webhook endpoint is made of. */
export const CreateInput = Schema.Struct({
  /** Where its webhooks are sent. */
  url: Url,
  /** What people call it. */
  description: Description,
  /** Which events it gets: `["sales.*"]`, or `["*"]` for every one that the host offers. */
  types: Types,
});

/** What a new webhook endpoint is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a webhook endpoint; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Where its webhooks are sent. */
  url: Schema.optionalKey(Url),
  /** What people call it. */
  description: Schema.optionalKey(Description),
  /** Which events it gets. */
  types: Schema.optionalKey(Types),
});

/** What to change of a webhook endpoint. */
export type UpdateInput = typeof UpdateInput.Type;

/** How long a replaced secret goes on signing: at most 7 days. */
export const Overlap = Schema.DurationFromMillis.check(
  Schema.makeFilter(
    (overlap: Duration.Duration) => Duration.isLessThanOrEqualTo(overlap, Duration.days(7)),
    {
      identifier: "Overlap",
      title: "Overlap",
      description: "How long a replaced secret goes on signing: at most 7 days",
    },
  ),
);

/** How long a replaced secret goes on signing. */
export type Overlap = typeof Overlap.Type;

/** How a secret is replaced. */
export const RotateInput = Schema.Struct({
  /**
   * How long the old secret goes on signing beside the new one: a day by
   * default. Give none for a secret that has leaked.
   */
  overlap: Schema.optionalKey(Overlap),
});

/** How a secret is replaced. */
export type RotateInput = typeof RotateInput.Type;

/** An endpoint with the signing secret that was made for it, for its receiver. */
export interface WithSecret {
  /** The endpoint. */
  readonly endpoint: WebhookEndpoint;
  /** The secret that its webhooks are signed with. */
  readonly secret: Redacted.Redacted;
}
