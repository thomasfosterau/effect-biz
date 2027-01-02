/**
 * Who a request is from, and what they may do.
 *
 * The first half stands in for the application's own sign-in: it believes the
 * `x-user-id` header, so never serve it to anybody. The second is effect-auth's
 * policies over every module's actions, which a real application writes too:
 * `modules/` says which of them staff may take, and what the system does.
 */
import * as LookUp from "@thomasfosterau/effect-biz-orm/LookUp";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { modules } from "./Modules.ts";

/** Somebody who may call the host. */
export interface Account {
  /** The one tenant they belong to. */
  readonly tenantId: Tenancy.TenantId;
  /** What they are authorised as. */
  readonly principal: Auth.Entity.EntityRef;
  /** The roles the policies below are about. */
  readonly roles: ReadonlyArray<"admin" | "staff">;
}

/** Everybody who may call the host: the application's own users, in life. */
export class Directory extends Context.Service<Directory, ReadonlyArray<Account>>()(
  "example-host/Directory",
) {}

/** The headers a request says who it is from with. */
const Credentials = Schema.Struct({
  "x-tenant-id": Tenancy.TenantId,
  "x-company-id": Tenancy.CompanyId,
  "x-user-id": Schema.NonEmptyString,
});

/**
 * Whom each request acts for. It checks what every host has to: that the user
 * belongs to the tenant, and that the company is one of the tenant's.
 */
export const layerRequestContext: Layer.Layer<
  Api.RequestContext,
  never,
  Directory | Company.CompanyRepository
> = Layer.effect(
  Api.RequestContext,
  Effect.gen(function* () {
    const accounts = yield* Directory;
    const companies = yield* Company.CompanyRepository;

    return {
      resolve: Effect.fn("RequestContext.resolve")(function* (headers) {
        const {
          "x-tenant-id": tenantId,
          "x-company-id": companyId,
          "x-user-id": user,
        } = yield* Schema.decodeUnknownEffect(Credentials)(headers).pipe(
          Effect.mapError(() => new Api.Unauthenticated()),
        );
        const { principal } = yield* Effect.fromOption(
          Array.findFirst(
            accounts,
            (account) => account.principal.id === user && account.tenantId === tenantId,
          ),
          () => new Api.Unauthenticated(),
        );
        yield* companies.get(companyId).pipe(
          Tenancy.withTenant(tenantId),
          Effect.catchTag("NotFound", () =>
            Effect.fail(
              BizError.Forbidden.make({
                action: Authorization.company.action("read"),
                resource: Auth.Entity.formatRef(Auth.Entity.ref("Company", companyId)),
              }),
            ),
          ),
        );

        return { tenantId, companyId, principal, actor: Authorization.toActor(principal) };
      }),
    };
  }),
);

/** Every action there is, so that a policy that misspells one stops the host from starting. */
const model = Authorization.model({
  principals: ["User", Auth.System.entityType],
  catalogues: [...Array.flatMap(modules, ({ catalogues }) => catalogues), Authorization.company],
  entities: {
    User: { ...PartyAccess.declaration, memberOf: ["Role"] },
    Role: {},
  },
});

const { eq, inScope, permit } = Auth.Policy;

const role = (name: Account["roles"][number]) => Auth.Entity.ref("Role", name);

const policies = [
  permit({ id: "admins-do-everything", principal: inScope(role("admin")) }),
  ...Array.map(
    Array.flatMap(modules, ({ staff }) => staff),
    (id) =>
      permit({
        id: `staff-${id}`,
        principal: inScope(role("staff")),
        action: eq(Auth.Entity.ref("Action", id)),
      }),
  ),
  // What reads other modules, and what follows events: each does only what its module lists.
  ...LookUp.policies(Array.flatMap(modules, ({ systems }) => systems)),
  // Customers and their own tickets.
  ...TicketAccess.policies,
];

/** What the policies read: a user's roles and party, and a ticket's requester. */
const layerResolvers = Layer.unwrap(
  Effect.gen(function* () {
    const accounts = yield* Directory;

    const roles = Auth.Authorizer.memoryEntityResolver(
      Array.map(accounts, (account) =>
        Auth.Entity.entity(account.principal, { parents: Array.map(account.roles, role) }),
      ),
    );
    return Authorization.layerResolvers({
      User: yield* PartyDirectory.resolver(roles),
      Ticket: yield* Service.resolver,
    });
  }),
);

/** The `Authorizer` every module asks, and the resolver behind it. */
export const layerAuthorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({ policies, model }),
).pipe(Layer.provideMerge(layerResolvers));
