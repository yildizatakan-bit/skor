# Model improvement validation

These changes are proposed in PR #32. They are not deployed.

## Team ML v2

- Training: 4509 matches.
- Calibration: 1503 matches.
- Untouched chronological test: 1504 matches.
- Basic ML: 50.13% accuracy, log loss 1.015921.
- Team ML v2: 54.72% accuracy, log loss 0.985484.
- Input snapshot SHA256: 914b7b60558d1a778df765516d8e273978570ff6ddbf3d7d208086d7c845475e.
- Features use only completed results at least four hours before kickoff. Calibration and test periods are separate.
- Deployment policy: selectable experimental challenger; no automatic replacement.
- These historical test metrics are not prospective live success.

## MLPlus v3

- Eligible observed-player cohort: 90 matches.
- Status: base_fallback_insufficient_validation.
- There is insufficient independent calibration/test data. Production inference therefore retains the explicitly labelled base-ML fallback.
- Old team-only examples are excluded from player-feature training.
- Per-90 and per-appearance rates remain separate, with missing-value coverage and position context.
- Versioned records start prospectively. No results are retrospectively invented for player Poisson/ML.

## Verification

Local checks passed: Python compilation, model/cohort/time-boundary unit tests, MLPlus probability/scorer/history compatibility checks, JS syntax, scorer UI regression checks and current/all/legacy evaluation scopes.

The read-only GitHub workflow runs full training, checks input and settled-history preservation, and uploads review artifacts when triggered. No GitHub workflow success is claimed before it actually runs.

Existing production archives and predictions are not edited by the new team challenger or evaluation writer.
