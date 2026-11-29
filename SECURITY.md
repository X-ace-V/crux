# Security policy

## Supported versions

Only the latest release gets security fixes. The app updates itself unless
you turned off automatic update checks (Settings → General → About), so make
sure you are on the newest version before reporting.

## Reporting a vulnerability

Please report privately through GitHub:
[**Report a vulnerability**](https://github.com/X-ace-V/crux/security/advisories/new)
(repository **Security** tab → **Advisories**). Don't open a public issue.

Include what you found, how to reproduce it, the affected version and OS, and
the impact you expect. You'll get an answer in the advisory thread; fixes are
coordinated there before anything is published.

## Scope

In scope: other websites or origins reaching the local backend, generated or
remote content gaining app privileges, channel or extension pairing bypasses,
and secrets leaking off the machine or into logs and child processes.

Out of scope: things the agent can do because you asked it to. Crux runs
shell commands as your user by design, and paired channel messages run
without per-command approval (see the
[security model](README.md#security-model)).
