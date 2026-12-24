# @thomasfosterau/effect-biz-crm

**Disclaimer:** This is an experiment. Don't use it in production.

**Not published yet.** The package is `"private": true` until its npm bootstrap and trusted publisher exist; removing `private` (with its first changeset) is the owner's step ([PUBLISHING.md](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/PUBLISHING.md#a-new-package)).

Customer relationships for the effect-biz package family. A lead is somebody who may become a customer: capture them from a web form or enter them by hand, work them, and convert them to a party.

## Install

```sh
pnpm add effect @thomasfosterau/effect-biz @thomasfosterau/effect-biz-party @thomasfosterau/effect-biz-crm @thomasfosterau/effect-auth
```

`effect` (`^4.2.0`) and `@thomasfosterau/effect-auth` (`>=0.13.0 <0.21.0`) are peers. Every command and read is authorised by effect-auth's `Authorizer`.

The [guide](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/crm/leads.md) has a complete example.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./Leads` | The `Leads` service: `create`, `capture`, `update`, `assign`, `setStatus`, `disqualify`, `findDuplicates`, `convert` and the reads, each authorised, validated and recorded; its action catalogue and `layer`. |
| `./Lead` | The `Lead` entity, what it holds, and the commands' inputs. |
| `./LeadScoring` | The `LeadScoring` port, and `layer`, which scores by the host's rules. |
| `./LeadEvent` | The domain events the commands record. |
| `./LeadSubscriber` | The subscriber that moves a merged party's leads to the party that replaced it. |
| `./LeadRepository` | The persistence port, its `LeadQuery`, and `layerMemory`. |

## Links

- [effect-biz](https://github.com/thomasfosterau/effect-biz): the package family, its roadmap and the core's conventions.

## License

MIT © Thomas Foster
