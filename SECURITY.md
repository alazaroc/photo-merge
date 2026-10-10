# Security Policy

## Reporting a vulnerability

If you discover a security vulnerability, please report it privately — **do not
open a public issue**.

Use GitHub's [private vulnerability reporting](https://github.com/alazaroc/photo-merge/security/advisories/new)
(Security → Report a vulnerability), or contact the maintainer directly.

Please include:

- A description of the issue and its impact.
- Steps to reproduce or a proof of concept.
- Affected component (CLI, metadata handling, conversion pipeline).

You can expect an initial response within a few days. Once the issue is
confirmed and fixed, coordinated disclosure is welcome.

## Scope

This is a personal open-source project. There is no bug-bounty program, but
responsibly reported issues are genuinely appreciated and will be credited if
you'd like.

## Good to know

- This is a **local CLI**: it processes your photos and videos on your own machine
  and makes no network calls with your files.
- GPS and EXIF metadata are preserved by default — use the strip option if you
  want to remove location/personal metadata before sharing.
- Deduplication is content-based (SHA-256); no file content is ever uploaded.
