/** Unit: which URLs a webhook may be sent to, with a resolver of fixed names. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Destination from "../../src/webhooks/Destination.ts";

const names: Record.ReadonlyRecord<string, ReadonlyArray<string>> = {
  "public.test": ["93.184.215.14", "2606:4700::1111"],
  "mixed.test": ["93.184.215.14", "10.0.0.5"],
  "private.test": ["10.0.0.5"],
  "scoped.test": ["93.184.215.14", "fe80::1%eth0"],
};
const resolver = Layer.succeed(
  Destination.HostResolver,
  Destination.HostResolver.of({
    lookup: (name) => Effect.succeed(Option.getOrElse(Record.get(names, name), () => [])),
  }),
);

const verdict = (url: string, allowed: Destination.Allowed = {}) =>
  Destination.check(url).pipe(
    Effect.provideService(Destination.AllowedDestinations, allowed),
    Effect.match({ onFailure: ({ reason }) => reason, onSuccess: () => "allowed" }),
  );

const verdicts = (urls: ReadonlyArray<string>, allowed?: Destination.Allowed) =>
  Effect.map(
    Effect.forEach(urls, (url) => verdict(url, allowed), { concurrency: 1 }),
    (given) => Record.fromEntries(urls.map((url, index) => [url, given[index]] as const)),
  );

const all = (urls: ReadonlyArray<string>, reason: string) =>
  Record.fromEntries(urls.map((url) => [url, reason] as const));

layer(resolver)("Destination", (it) => {
  it.effect("allows public hosts, by name and by address", () =>
    Effect.gen(function* () {
      const urls = [
        "https://public.test/hooks",
        "https://public.test:8443/hooks",
        "https://1.1.1.1",
        "https://[2606:4700::1111]/hooks",
      ];
      expect(yield* verdicts(urls)).toEqual(all(urls, "allowed"));
    }),
  );

  it.effect("refuses what is not public, however it is written", () =>
    Effect.gen(function* () {
      const urls = [
        "https://private.test",
        // One private address among public ones.
        "https://mixed.test",
        "https://127.0.0.1",
        // Other ways to write 127.0.0.1.
        "https://2130706433",
        "https://0x7f.1",
        "https://[::ffff:127.0.0.1]",
        "https://169.254.169.254/latest/meta-data",
        "https://100.64.0.1",
        "https://192.168.1.1",
        "https://0.0.0.0",
        "https://224.0.0.1",
        "https://[::1]",
        "https://[::]",
        "https://[fe80::1]",
        "https://[fd00::1]",
        // NAT64, 6to4 and Teredo, each around a private IPv4 address.
        "https://[64:ff9b::a00:5]",
        "https://[2002:a00:5::1]",
        "https://[2001:0:a00:5::1]",
      ];
      expect(yield* verdicts(urls)).toEqual(all(urls, "not-public"));
    }),
  );

  it.effect("refuses other schemes, credentials and names that it can't find", () =>
    Effect.gen(function* () {
      const invalid = [
        "/hooks",
        "ftp://public.test",
        "file:///etc/passwd",
        "https://a:b@public.test",
      ];
      expect(yield* verdicts(invalid)).toEqual(all(invalid, "invalid"));
      expect(yield* verdict("http://public.test")).toBe("insecure");
      expect(yield* verdict("https://unknown.test")).toBe("unresolved");
      // An address that it can't read, beside one that it can.
      expect(yield* verdict("https://scoped.test")).toBe("unresolved");
    }),
  );

  it.effect("allows what the host opts into, and no more", () =>
    Effect.gen(function* () {
      const allowed = { http: true, networks: ["127.0.0.0/8", "not a network"] };
      expect(yield* verdict("http://127.0.0.1:3000", allowed)).toBe("allowed");
      expect(yield* verdict("https://[::ffff:127.0.0.1]", allowed)).toBe("allowed");
      expect(yield* verdict("http://private.test", allowed)).toBe("not-public");
      expect(yield* verdict("https://[::1]", allowed)).toBe("not-public");
    }),
  );
});
