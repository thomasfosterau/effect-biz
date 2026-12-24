import type * as Auth from "@thomasfosterau/effect-auth";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";

/** What every module's API suite shares: a host whose caller a test chooses. */

/** Who the next request is from; nobody until a test says. */
export class SignedIn extends Context.Service<SignedIn, Ref.Ref<Option.Option<Api.Caller>>>()(
  "test/SignedIn",
) {}

const layerContext = Layer.effect(
  Api.RequestContext,
  Effect.map(SignedIn, (signedIn) => ({
    resolve: () =>
      Effect.flatMap(
        Ref.get(signedIn),
        Option.match({
          onNone: () => Effect.fail(new Api.Unauthenticated()),
          onSome: Effect.succeed,
        }),
      ),
  })),
).pipe(Layer.provideMerge(Layer.effect(SignedIn, Ref.make(Option.none()))));

/** What a host provides both surfaces with, for the caller who is signed in. */
export const surfaces = Layer.mergeAll(
  JsonApi.layer,
  Api.layerRpc,
  JsonApi.layerIdempotency(Idempotency.memoryStore()),
).pipe(Layer.provideMerge(Layer.merge(layerContext, RpcSerialization.layerJson)));

/** Makes the requests that follow come from a principal of a tenant's current company. */
export const signInTo = (tenantId: Tenancy.TenantId) =>
  Effect.fn("signIn")(function* (principal: Auth.Entity.EntityRef) {
    const { companyId } = yield* Tenancy.CompanyContext;
    yield* Ref.set(
      yield* SignedIn,
      Option.some({ tenantId, companyId, actor: Authorization.toActor(principal), principal }),
    );
  });

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** Sends an RPC of a group as JSON over HTTP, as a client that no type holds, and reads the answer. */
export const sendRpcTo = <Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>) =>
  Effect.fn("sendRpc")(function* (tag: string, payload: Schema.Json) {
    const serve = yield* RpcServer.toHttpEffect(group);
    const request = new Request("http://localhost/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: encodeJson([{ _tag: "Request", id: "1", tag, payload, headers: [] }]),
    });
    const response = yield* Effect.provideService(
      serve,
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(request),
    );
    return yield* HttpClientResponse.fromWeb(
      HttpClientRequest.get(request.url),
      HttpServerResponse.toWeb(response),
    ).text;
  });
