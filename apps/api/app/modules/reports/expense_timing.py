"""Select expense response windows on training history only."""

import numpy as np


class TimingIssue(ValueError):
    pass


def _correlations(outcome, driver, controls, minimum):
    """Signed partial correlation and its stability across two chronological halves."""
    pair = np.column_stack([outcome, driver])
    valid = np.isfinite(pair).all(axis=1) & np.isfinite(controls).all(axis=1)
    if valid.sum() < minimum:
        return None
    x, pair = controls[valid], pair[valid]
    residual = pair - x @ np.linalg.lstsq(x, pair, rcond=None)[0]
    if np.any(np.linalg.norm(residual, axis=0) <= 1e-12 * np.linalg.norm(pair, axis=0)):
        return None
    scores = []
    for part in (residual, *np.array_split(residual, 2)):
        centered = part - part.mean(axis=0)
        scale = np.linalg.norm(centered, axis=0).prod()
        scores.append(float(centered[:, 0] @ centered[:, 1] / scale) if scale else 0.)
    return scores


def select_timing(outcome, controls, candidates, reverse, minimum):
    """Each candidate is one complete exposure series, not an extra fitted slope.

    Keep simpler profiles first for ties. Refine each expense conditional on the
    others so a strong channel doesn't determine the timing of a weaker one.
    Future spending is a diagnostic only; it never enters a fitted prediction.
    """
    base = np.column_stack([np.ones(len(outcome)), controls])
    selected = {}
    for _ in range(3):
        previous = selected.copy()
        for key, profiles in candidates.items():
            others = [candidates[k][choice] for k, choice in selected.items() if k != key]
            x = np.column_stack([base, *others])
            strengths = {}
            for choice, series in profiles.items():
                scores = _correlations(outcome, series, x, minimum)
                if scores is not None:
                    strengths[choice] = abs(scores[0])
            if not strengths:
                raise TimingIssue("Not enough independent spending history to check timing. Check for missing or overlapping inputs.")
            best = max(strengths.values())
            selected[key] = next(choice for choice, strength in strengths.items() if best - strength < 1e-8)
        if selected == previous:
            break

    correlations = {}
    for key, series in reverse.items():
        others = [candidates[k][choice] for k, choice in selected.items() if k != key]
        x = np.column_stack([base, *others])
        scores = _correlations(outcome, candidates[key][selected[key]], x, minimum)
        if scores is None:
            raise TimingIssue("The selected expenses cannot be separated reliably.")
        strength, first, second = scores
        for future in series:
            backward = _correlations(outcome, future, x, minimum)
            if (backward and abs(backward[0]) > max(.25, abs(strength))
                    and backward[1] * backward[2] > 0):
                raise TimingIssue("The result has a stronger link to later spending than earlier spending. Check whether spending followed sales before testing an increase.")
        if first * second <= 0 or strength * first <= 0:
            raise TimingIssue("The spending relationship changed direction across earlier periods. Keep spending unchanged and check what changed.")
        correlations[key] = strength
    return selected, correlations
