---
"@thomasfosterau/effect-biz": minor
---

Add `Encryption`, a port that encrypts a value for the record it is kept for, and `Encryption.layer`, which does it with keys of your own (AES-256-GCM on Web Crypto). `effect-biz-orm/SecretStore` keeps secrets in the host's database with it, and its `reencrypt` moves them to a new key. `Testing.encryptionContract` checks any other adapter, and `Testing.secretStoreContract` now uses references of the form `<tenant id>/<id>`, as `SecretStore.newRef` makes.
