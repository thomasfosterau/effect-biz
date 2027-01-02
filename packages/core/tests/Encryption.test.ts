/** Unit: `Encryption.layer`, and the contract of the port over it. */
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { describe, expect } from "vite-plus/test";
import * as Encryption from "../src/Encryption.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as Testing from "../src/Testing.ts";

const owner: Encryption.Owner = {
  tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
  kind: "Note",
  id: "1",
};

/** 32 bytes that are all the same, in Base64. */
const keyOf = (byte: number) => Redacted.make(Base64.encode(new Uint8Array(32).fill(byte)));

const withKeys = (keys: Encryption.Keys) => Effect.provide(Encryption.layer(keys));

const encrypt = (value: string) =>
  Encryption.Encryption.use((encryption) => encryption.encrypt(Redacted.make(value), owner));

const decrypt = (encrypted: Encryption.Encrypted) =>
  Encryption.Encryption.use((encryption) => encryption.decrypt(encrypted, owner));

layer(
  Layer.unwrap(
    Effect.map(Encryption.generateKey, (key) =>
      Encryption.layer({ current: "a", keys: { a: key } }),
    ),
  ),
)("the encryption contract over keys", (it) => {
  Array.forEach(Testing.encryptionContract(), (contractCase) =>
    it.effect(contractCase.name, () => contractCase.run),
  );
});

describe("Encryption.layer", () => {
  // What is stored has to be read by every later version.
  it.effect("reads what the first version wrote", () =>
    Effect.gen(function* () {
      const value = yield* decrypt({
        keyName: "a",
        ciphertext: "v1.BwcHBwcHBwcHBwcH/TBO13xMOGJW/+nSgDb3+UKbGp1o",
      });
      expect(Redacted.value(value)).toBe("päss");
    }).pipe(withKeys({ current: "a", keys: { a: keyOf(1) } })),
  );

  it.effect("reads what is under an earlier key, until the key is removed", () =>
    Effect.gen(function* () {
      const old = yield* encrypt("one").pipe(
        withKeys({ current: "a", keys: { a: keyOf(1), b: keyOf(2) } }),
      );
      const read = yield* decrypt(old).pipe(
        withKeys({ current: "b", keys: { a: keyOf(1), b: keyOf(2) } }),
      );
      expect(Redacted.value(read)).toBe("one");
      const removed = yield* Effect.flip(
        decrypt(old).pipe(withKeys({ current: "b", keys: { b: keyOf(2) } })),
      );
      expect(removed).toMatchObject({ _tag: "Undecryptable", reason: "unknown-key" });
      const swapped = yield* Effect.flip(
        decrypt(old).pipe(withKeys({ current: "a", keys: { a: keyOf(2) } })),
      );
      expect(swapped).toMatchObject({ _tag: "Undecryptable", reason: "refused" });
    }),
  );

  it.effect.each([
    ["a key that is too short", { a: Redacted.make("c2hvcnQ=") }, "malformed"],
    ["a key that is no Base64", { a: Redacted.make("hunter2 is no key") }, "malformed"],
    ["a current key that is not there", { b: keyOf(1) }, "missing"],
  ] as const)("refuses %s, and repeats nothing of it", ([, keys, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(encrypt("one").pipe(withKeys({ current: "a", keys })));
      expect(error).toMatchObject({ _tag: "InvalidKeys", keyName: "a", reason });
      expect(Record.values(error).join()).not.toMatch(/hunter2|c2hvcnQ/);
    }),
  );
});
