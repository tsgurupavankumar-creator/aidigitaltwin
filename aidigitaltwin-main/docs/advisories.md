# Production npm audit advisories

Audit date: **2026-12-07**. Command: `npm audit --omit=dev --json`.

The current installed versions are Next.js **15.5.29**, Prisma **6.19.3**, and
`@prisma/client` **6.19.3**. The audit found 6 vulnerable package entries:
1 moderate and 5 high.

| Package / dependency path | Advisory | Severity | Affected range | Classification | Fix / remaining risk |
|---|---|---|---|---|---|
| `next@15.5.29` via `next > postcss` | GHSA-qx2v-qp2m-jg93 | Moderate | PostCSS `<8.5.10` | Runtime framework plus build CSS tooling | `node_modules/next/node_modules/postcss` is <=8.5.22. npm offers Next 16.5.1 major upgrade. Deferred; PostCSS is a build-time dependency nested in Next. |
| `next@15.5.29` via `next > postcss` | GHSA-6g55-p6wh-862q | High | PostCSS `<=8.5.11` | Runtime framework plus build CSS tooling | Source-map disclosure risk in nested PostCSS. npm offers Next 16.5.1 major upgrade. |
| `next@15.5.29` via `next > postcss` | GHSA-fxqj-rqcc-2cmp | Moderate | PostCSS `<=8.5.22` | Runtime framework plus build CSS tooling | Incomplete prior fix; nested dependency remains affected. |
| `next@15.5.29` via `next > postcss` | GHSA-r28c-9q8g-f849 | High | PostCSS `<=8.5.17` | Runtime framework plus build CSS tooling | Path/source-map disclosure risk. Deferred for Next 15 compatibility validation. |
| `deepmerge-ts` at `@prisma/config > deepmerge-ts` | GHSA-ggr8-5vv4-36mx | High | `<8.0.0` | Prisma CLI/config build-time tooling | npm proposes Prisma 7.10.1 major upgrade. Not applied; it may change configuration and engine behavior. |
| `effect@<=3.22.0` at `@prisma/config > effect` | GHSA-7589-6fvf-x4pw | High | `<=3.22.0` | Prisma CLI/config build-time tooling | ReDoS in schema regex tooling. npm proposes Prisma 7 major upgrade. Deferred pending Prisma 6-compatible fix and migration testing. |
| `prisma@6.19.3` aggregate | Depends on affected `@prisma/config` | High | Prisma range reported by npm | CLI/build-time | The audit does not offer a safe non-major fix; npm suggests Prisma 6.12.0 and 7.10.1, both incompatible with a no-major policy. |

Safe non-major package updates were not applied because `npm audit fix`
without `--force` does not clear these advisories. `npm audit fix --force`
was not run. Major Next 16 and Prisma 7 upgrades remain deferred because they
require architecture/compatibility and full E2E revalidation.

This document intentionally does not mark unresolved advisories as resolved.
