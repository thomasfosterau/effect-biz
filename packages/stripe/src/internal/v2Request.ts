/**
 * Where stripe-node sends a `/v2` request differently from Distilled.
 * `StripeHttp` maps every request it hands Distilled through
 * {@link v2RequestPolicy}, which tells a `/v2` request by its URL, as the SDK
 * does by its path (`getAPIMode`).
 *
 * @module
 */

import { HttpClientRequest } from "effect/http";

/**
 * The SDK's `/v2` request policy, for requests to `apiBaseUrl`: a `/v2`
 * `DELETE` without an `Idempotency-Key` gets `generatedKey` (stripe-node keys
 * every `/v2` `POST` and `DELETE`, `_defaultIdempotencyKey`). `generatedKey`
 * is made once per call, so every attempt of the call carries the same one;
 * omitting it adds none. Any other request passes as it is.
 */
export const v2RequestPolicy =
  (apiBaseUrl: string, generatedKey?: string) =>
  (request: HttpClientRequest.HttpClientRequest): HttpClientRequest.HttpClientRequest =>
    request.url.startsWith(`${apiBaseUrl}/v2/`) &&
    request.method === "DELETE" &&
    generatedKey !== undefined &&
    request.headers["idempotency-key"] === undefined
      ? HttpClientRequest.setHeader(request, "Idempotency-Key", generatedKey)
      : request;
