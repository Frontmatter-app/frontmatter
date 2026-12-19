# Security policy

## Reporting a vulnerability

**Please do not open a public issue.**

Report privately to **security@frontmatter.app**, or through GitHub's
[private vulnerability
reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
on this repository.

Please include what you can:

- What the issue is and roughly how severe you think it is
- Steps to reproduce, or a proof of concept
- Affected version or commit
- Anything you think would make a good fix

**What to expect:** acknowledgement within 3 working days, an assessment with a
rough timeline within 10, and credit in the advisory when the fix ships, unless
you would rather stay anonymous. If we disagree that something is a
vulnerability, we will explain why rather than going quiet.

Please give us reasonable time to ship a fix before disclosing publicly. We will
not pursue legal action over good-faith research that respects other people's
data and does not degrade the service for others.

## Supported versions

Fixes land on the latest release. There are no long-term support branches yet.

## Scope

**In scope**

- The desktop application in this repository
- Anything that lets a compromised webview read files outside the open workspace
- Credential handling: git provider tokens, OAuth flows, keychain storage
- Supply-chain issues in our build or release process

**Out of scope**

- Vulnerabilities in third-party dependencies with no exploitable path in
  Frontmatter — report those upstream, though we would like to know
- Social engineering, physical attacks, or denial of service by volume
- Missing hardening headers with no demonstrated impact

## Hardening the desktop app

- Frontmatter builds are unsigned during pre-release. Verify checksums.
- The app runs the system `git` binary as a subprocess. A compromised `git` on
  `PATH` compromises the app.
- Workspaces are ordinary directories. Opening an untrusted workspace means
  rendering untrusted markdown; we treat preview rendering as a security
  boundary and want to hear about escapes from it.
- Git provider tokens stay in the operating system keychain. The webview does
  not receive the raw token; forge HTTP requests are signed in Rust.
- Filesystem access from the webview is limited to the open workspace.

## Residual risks

**`.frontmatter/permissions.toml` is client-enforced.** It narrows what the app
offers; it is not a boundary. The enforced ceiling is the git provider's own
answer about who may write to the repository. Someone using `git` directly is
bound by that and by nothing in the file.
