# e2e/

Playwright covers the journeys that must not break: the home page, admin credentials, session creation from a credential, joining, host player-QR scan and ticket assignment, previous-ticket keep, host tabs, settings, the live game and marking, Kinh, rematch, the presentation screen, reconnect and resilience, co-host promotion and the host archive. Separate browser contexts stand in for host, player and presentation. Add a spec here when a user-visible flow changes.

`pnpm test:e2e` runs Chromium only against the production server. The Playwright config starts `pnpm start` on `http://127.0.0.1:3000` and `pnpm worker:e2e` on `http://127.0.0.1:8787`, so run `pnpm build` first. Tests default the stored language to English because the app defaults to Vietnamese.

## Journey evidence

Existing end-to-end specs capture journey evidence at key checkpoints into `test-results/evidence`, attached to the Playwright report. CI uploads the PNGs as the `journey-evidence` artifact, stores them on the unprotected `visual-evidence-store` branch under `pr-<number>/` or `main/`, and updates a sticky PR comment with the tested commit SHA, the run outcome, a link to the Actions run, visual changes first, and the full journey gallery in a collapsed `<details>` block below.

## Visual snapshots

Tests tagged `{ tag: "@visual" }` compare deterministic screenshots against committed baselines in `e2e/snapshots`, using fixed viewports, English, light colour scheme, reduced motion, fixed session data and draws, and masks for dynamic PINs, join links and QR codes plus hidden ticket numbers. On same-repo PRs CI runs the normal e2e suite against the PR's own baselines first, then compares the PR screens against `main`'s committed snapshots into `test-results/visual-main`, so visual changes are always compared with `main`, even after the `update-snapshots` workflow has committed new PR baselines. CI stores only the changed snapshots' expected (main), actual (PR) and diff images on `visual-evidence-store` under `pr-<number>/visual/` and lists them under "Visual changes vs main" in the same sticky comment, above the collapsed journey evidence gallery; it shows the `update-snapshots` instruction when the normal run failed, or notes that the changes are already reflected in the PR's snapshot baselines when it passed.

The expected/actual/diff images from `test-results/visual-main` also live in the `playwright-results` artifact uploaded when the end-to-end job fails, together with journey evidence and Playwright error contexts.

Apply the `update-snapshots` label to a PR to accept visual changes. The Update snapshots workflow checks the PR comes from this repository, runs the `@visual` tests with `--update-snapshots`, commits only `e2e/snapshots` as `github-actions[bot]`, pushes to the PR head branch without force, dispatches CI for the new commit with the `workflow_dispatch` `pr` input and always removes the label; the normal e2e run still checks the PR's baselines for acceptance, while the separate comparison run keeps showing the PR's visual changes against `main`. If the label does not exist, create it once with `gh label create update-snapshots -R jdnhlf/lo-to`.

A push made with `GITHUB_TOKEN` does not trigger new workflow runs, so the workflow dispatches `.github/workflows/deploy.yml` on the PR head branch; the CI deploy jobs run only on pushes to `main` or manual `workflow_dispatch` without a `pr` input. If a push fails because the branch moved, the workflow fetches and merges before retrying.

Run `pnpm exec playwright test --grep @visual --update-snapshots` locally only when generating initial baselines or recovering. To test the update workflow before it exists on `main`, run the Update snapshots workflow via `workflow_dispatch` with the PR number; the `pull_request` labeled trigger only fires once the workflow is on the default branch.
