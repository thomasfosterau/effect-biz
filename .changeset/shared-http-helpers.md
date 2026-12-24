---
"@thomasfosterau/effect-biz": minor
---

`JsonApi` has the helpers every module's `./HttpApi` had a copy of, for a host's own modules too: `HandlersOf` types an exported record of handlers, `collectionOf` makes a page a collection document with its links, `pageRequestOf` and `pairOf` read a list's parameters, `updateOf` refuses an update whose document is of another resource than its address, and `actionPayload` / `createPayload` are the payloads of actions and creates. `Api.PageRequest` is the schema of a list's page.

A list given only one of two parameters that go together (`accountType` and `accountId`, `assigneeType` and `assigneeId`) is refused in the same words by every module.
