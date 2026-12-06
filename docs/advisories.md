# Production npm audit advisories

Source: `npm audit --omit=dev --json`, rerun 2026-12-06 after `npm audit fix`.
The audit reports 6 vulnerable package entries containing 9 distinct GHSA
advisories (1 moderate and 5 high package severities).

| Package | Advisory | Severity | Affected range | Why deferred | Target fix |
|---|---|---:|---|---|---|
| `deepmerge-ts` | GHSA-ggr8-5vv4-36mx | High | `<8.0.0` | Transitive via Prisma config; npm only offers a Prisma config/CLI major change. | `deepmerge-ts >=8.0.0`, via a supported Prisma release |
| `effect` | GHSA-7589-6fvf-x4pw | High | `<=3.22.0` | Transitive via Prisma config; same Prisma major compatibility issue. | `effect >3.22.0`, via a supported Prisma release |
| `next` | GHSA-7qx7-33qx-rqx2 | Moderate | `15.0.0`–`15.5.28` | Current Next 15 line is retained pending explicit framework migration/build/E2E validation. | Patched Next.js release after `15.5.28`; audit's offered fix is `16.5.0` (major) |
| `next` | GHSA-f3mh-rxg3-f5g2 | Moderate | `15.0.0`–`15.5.28` | Edge-runtime cookie exposure; runtime routes and deployment behavior require migration testing. | Patched Next.js release after `15.5.28`; audit's offered fix is `16.5.0` (major) |
| `next` | GHSA-pc58-hwjq-p385 | Moderate | `<=15.5.28` | Response forwarding behavior needs deployment-specific compatibility testing. | Patched Next.js release after `15.5.28`; audit's offered fix is `16.5.0` (major) |
| `postcss` | GHSA-qx2v-qp2m-jg93 | Moderate | `<8.5.10` | Nested under Next.js; current dependency tree only reports a fix through a Next major update. | `postcss >=8.5.10`; prefer latest patched version |
| `postcss` | GHSA-6g55-p6wh-862q | High | `<=8.5.11` | Nested under Next.js; arbitrary source-map disclosure needs a compatible dependency-tree update. | `postcss >8.5.11`; prefer latest patched version |
| `postcss` | GHSA-fxqj-rqcc-2cmp | Moderate | `<=8.5.22` | Incomplete earlier fix; keep the bundler dependency aligned with supported Next version. | `postcss >8.5.22`; prefer latest patched version |
| `postcss` | GHSA-r28c-9q8g-f849 | High | `<=8.5.17` | Nested under Next.js; path traversal source-map disclosure needs compatibility verification. | `postcss >8.5.17`; prefer latest patched version |

`npm audit fix` was attempted without `--force`; it made compatible lockfile
updates but did not clear the remaining advisories. `npm audit fix --force`
was deliberately not run because npm proposes major upgrades (Next.js 16.5.0
and Prisma configuration/CLI 7.10.1). Re-test the app and E2E suite before
accepting those major upgrades.

The advisory IDs above are GHSA IDs; npm's audit JSON did not include CVE
identifiers for these entries.
