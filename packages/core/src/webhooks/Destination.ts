/**
 * Where a webhook may be sent: the public internet over HTTPS, unless the
 * host allows more. A tenant chooses an endpoint's URL, so a URL that reaches
 * the host's own network (a metadata service, a database's admin page) would
 * let a tenant use the host to get at it.
 *
 * {@link check} runs before every attempt, not only when an endpoint is
 * saved, as a name can point somewhere else later. It can't rule out a name
 * that answers it with one address and the connection, a moment later, with
 * another. A host that must rule that out sends through a proxy or a firewall
 * that refuses its private networks.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as IpNetwork from "effect/net/IpNetwork";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";

/** Why a webhook may not be sent to a URL. It names no address, which would tell a tenant about the host's network. */
export class DestinationRefused extends Schema.TaggedError<
  DestinationRefused,
  { readonly brand: unique symbol }
>()("DestinationRefused", {
  /**
   * - `invalid`: not an absolute URL, or one with a user name or a password;
   * - `insecure`: not `https`;
   * - `not-public`: its host is, or has, an address that is not public;
   * - `unresolved`: its host's name has no address, or none can be found now.
   */
  reason: Schema.Literals(["invalid", "insecure", "not-public", "unresolved"]),
}) {
  /** A message with the reason alone. */
  override get message(): string {
    return `A webhook may not be sent there: ${this.reason}`;
  }
}

/** What a host allows beyond the public internet over HTTPS. */
export interface Allowed {
  /**
   * Networks that are not public, such as `10.1.0.0/16`, or `127.0.0.1/32` in
   * development. One that is not written so allows nothing.
   */
  readonly networks?: ReadonlyArray<IpNetwork.IpNetworkInput>;
  /** Whether plain `http` will do, which shows the events to whoever is on the way. */
  readonly http?: boolean;
}

/**
 * What the host allows, as an endpoint is saved and as a webhook is sent:
 * nothing more by default. Whoever may save an endpoint can have the host
 * send to whatever is allowed here.
 */
export const AllowedDestinations = Context.Reference<Allowed>(
  "@effect-biz/webhooks/Destination/AllowedDestinations",
  { defaultValue: () => ({}) },
);

/**
 * IPv4 that is not public, from IANA's special-purpose registry, with the
 * multicast and reserved blocks.
 */
const IPV4_NOT_PUBLIC = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
];

/** The IPv6 that is given out for public use. Everything outside it is refused. */
const IPV6_PUBLIC = "2000::/3";

/**
 * What of it is not public, or carries an IPv4 address that could be private:
 * the protocol block with Teredo, documentation, and 6to4.
 */
const IPV6_NOT_PUBLIC = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"];

const isIn = (address: NetAddress.IpAddress, networks: ReadonlyArray<IpNetwork.IpNetworkInput>) =>
  Array.some(networks, (network) =>
    Result.match(IpNetwork.fromInput(network), {
      onFailure: () => false,
      onSuccess: (parsed) => IpNetwork.contains(parsed, address),
    }),
  );

/**
 * Whether an address is on the public internet. An IPv4 address inside an
 * IPv6 one (`::ffff:10.0.0.1`) is judged as itself.
 */
export const isPublic = (address: NetAddress.IpAddress): boolean => {
  const canonical = NetAddress.toCanonical(address);
  return NetAddress.isIpv4Address(canonical)
    ? !isIn(canonical, IPV4_NOT_PUBLIC)
    : isIn(canonical, [IPV6_PUBLIC]) && !isIn(canonical, IPV6_NOT_PUBLIC);
};

const refused = (reason: DestinationRefused["reason"]) => new DestinationRefused({ reason });

/** The address that a URL's host is, unless it is a name. */
const literalOf = ({ hostname }: URL): Option.Option<NetAddress.IpAddress> =>
  Result.getSuccess(NetAddress.ipFromString(hostname.replace(/^\[(.*)\]$/u, "$1")));

const mayReach = (address: NetAddress.IpAddress, { networks = [] }: Allowed): boolean =>
  isPublic(address) || isIn(NetAddress.toCanonical(address), networks);

/**
 * The URL, when its form is one that a webhook may be sent to. It looks no
 * name up, so it is what to check a URL with as it is saved.
 */
export const parse = (url: string, allowed: Allowed): Result.Result<URL, DestinationRefused> =>
  Option.liftThrowable(() => new URL(url))().pipe(
    Result.fromOption(() => refused("invalid")),
    Result.filterOrFail(
      ({ protocol, username, password }) =>
        (protocol === "https:" || protocol === "http:") && username === "" && password === "",
      () => refused("invalid"),
    ),
    Result.filterOrFail(
      ({ protocol }) => protocol === "https:" || allowed.http === true,
      () => refused("insecure"),
    ),
    Result.filterOrFail(
      (parsed) =>
        Option.match(literalOf(parsed), {
          onNone: () => true,
          onSome: (address) => mayReach(address, allowed),
        }),
      () => refused("not-public"),
    ),
  );

/**
 * What finds a host name's addresses: a port that the host fills with its
 * platform's resolver, the one that its `HttpClient` connects with.
 */
export class HostResolver extends Context.Service<
  HostResolver,
  {
    /**
     * Every address that the name has now, IPv4 and IPv6, each in its usual
     * form. None for a name that doesn't exist.
     */
    readonly lookup: (name: string) => Effect.Effect<ReadonlyArray<string>, BizError.Unavailable>;
  }
>()("@effect-biz/webhooks/Destination/HostResolver") {}

/** The addresses of a host's name. One that can't be read can't be judged, so it refuses them all. */
const lookup = (name: string) =>
  HostResolver.use((resolver) => resolver.lookup(name)).pipe(
    Effect.flatMap((found) =>
      Effect.fromResult(Result.all(Array.map(found, NetAddress.ipFromString))),
    ),
    Effect.filterOrFail((found) => Array.isReadonlyArrayNonEmpty(found)),
    Effect.mapError(() => refused("unresolved")),
  );

/**
 * The URL, when a webhook may be sent to it now: every address that its host
 * has is public, or in a network that the host allows. One that is not
 * refuses them all, as the connection could take any.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";
 *
 * const program = Effect.gen(function* () {
 *   const url = yield* Destination.check("https://hooks.example.com/biz");
 *   const inside = yield* Effect.flip(Destination.check("https://inside.example.com"));
 *   return [url.hostname, inside.reason];
 * });
 *
 * // In an application on Node.js, `dns.promises.lookup(name, { all: true })`.
 * const resolver = Destination.HostResolver.of({
 *   lookup: (name) =>
 *     Effect.succeed([name === "hooks.example.com" ? "93.184.215.14" : "169.254.169.254"]),
 * });
 * console.log(
 *   Effect.runSync(program.pipe(Effect.provideService(Destination.HostResolver, resolver))),
 * ); // ["hooks.example.com", "not-public"]
 * ```
 */
export const check = Effect.fnUntraced(function* (
  url: string,
): Effect.fn.Return<URL, DestinationRefused, HostResolver> {
  const allowed = yield* AllowedDestinations;
  const parsed = yield* Effect.fromResult(parse(url, allowed));
  // `parse` has judged a host that is an address.
  const named = Option.isSome(literalOf(parsed)) ? [] : yield* lookup(parsed.hostname);
  const isReachable = Array.every(named, (address) => mayReach(address, allowed));

  return isReachable ? parsed : yield* refused("not-public");
});
