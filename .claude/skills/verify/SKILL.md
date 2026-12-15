---
name: verify
description: Choose and run the right verification target for a change, and know what each suite can and cannot prove. Use before declaring any work complete.
---

# Verify

**Trigger:** you are about to say a change is finished, or you need to know
which checks a change requires.

## Choose one target

| Change | Target |
|---|---|
| A TypeScript module with unit tests | `npm run verify:fast` |
| Anything the SDK bundle or `dist/` layout touches | `npm run verify:frontend` |
| Python, a generated file, or a committed reference file | `npm run verify:pipeline` |
| DOM, CSS, visible text, a layer, a URL contract | `npm run verify:browser` |
| Two of the three areas, or a shared contract | `npm run verify:all` |

Run the smallest target that can fail on your change. Do not assemble the
underlying commands by hand; the targets are what CI runs.

## Browser checks

Read [Browser prerequisites](../../../docs/operations/verification.md#browser-prerequisites)
before `verify:browser` or `verify:all`. Use the existing suite with system
Chrome. If a prerequisite is missing, report the blocked target and run
applicable non-browser checks.

Use [Visible map checks](../../../docs/operations/verification.md#two-things-automated-tests-cannot-do)
for map rendering or hover. Report visual evidence separately from suite results.

## Done means

The chosen target exits zero, you have named it in your report, and any failure
you could not fix is stated with its output rather than summarised away. A
pre-existing failure is reported as pre-existing, not silently inherited.

Detail: [`docs/operations/verification.md`](../../../docs/operations/verification.md).
