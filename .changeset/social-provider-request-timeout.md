---
"@better-auth/core": patch
"better-auth": patch
---

Social providers accept a `timeout` option, in milliseconds, for the requests made while completing a sign-in: the code exchange, the user info requests and the key set requests. A provider that stops answering no longer keeps the OAuth callback waiting. A user info request that times out redirects with `unable_to_get_user_info`. No timeout is applied unless you set one.
