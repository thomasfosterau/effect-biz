---
"@thomasfosterau/effect-biz": minor
---

Add notes, attachments and an audit trail for any record, named by an `./EntityRef` (its kind and id). `./Notes` keeps plain-text and Markdown notes. `./Attachments` keeps files: their name, type, size and SHA-256 in the repository, and their bytes in the host's `./BlobStore`, checked each time they are read. `./AuditTrail` builds a record's history from the domain events that touched it, through one subscriber. `./Retention`'s `purge` erases every note and attachment on the records given, and records an event. `./Testing` gains `recordsContract`, for stores of these, and `blobStoreContract`, for a host's blob store.
