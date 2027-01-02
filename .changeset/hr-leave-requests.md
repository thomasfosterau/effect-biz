---
"@thomasfosterau/effect-biz": minor
---

Add leave requests to `hr`: `LeaveRequests` has people ask for leave, for whole days or parts of them. It works out the hours from their contract without public holidays, checks the balance, asks for approval through `workflow`, and takes approved days from the balance. Its `calendar` says who is away. `hr/LeaveRequestHttpApi` and `hr/LeaveRequestRpc` serve it. A leave type's `whenShort` may also be `warn`.
