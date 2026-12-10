"""Bisection method (interval halving), implemented from first principles."""


def find_bracket(f, lower=0.0, upper=1.0, min_lower=-0.9, max_upper=1e6):
    """Find [a, b] with f(a) > 0 > f(b) for the bond function f(r).

    A bond's price falls as its yield rises, so f(r) = P(r) − market price is
    strictly decreasing. We start from [0%, 100%] per period and widen only if needed:
      * f(0) < 0  → price exceeds the undiscounted cash flows → the yield is negative,
                   so search left (stopping at −90% per period);
      * f(1) > 0  → the yield exceeds 100% per period, so keep doubling the upper bound.
    """
    if f(lower) < 0:
        upper, lower = lower, -0.1
        while f(lower) < 0:
            if lower <= min_lower:
                raise ValueError("No sign change found: the yield is below −90% per period.")
            upper, lower = lower, max(lower * 2, min_lower)
    while f(upper) > 0:
        if upper >= max_upper:
            raise ValueError("No sign change found: the yield is implausibly high.")
        lower, upper = upper, upper * 2
    return lower, upper


def bisection(f, lower, upper, tol=1e-8, max_iter=100):
    """Solve f(x) = 0 on [lower, upper] by repeatedly halving the interval.

    Returns dict(root, converged, iterations, message, bracket, history).
    """
    history = []
    bracket = [lower, upper]

    def result(root, converged, message):
        return {"root": root, "converged": converged, "iterations": len(history),
                "message": message, "bracket": bracket, "history": history}

    f_lower, f_upper = f(lower), f(upper)
    if f_lower == 0:
        return result(lower, True, "The lower bound is an exact root.")
    if f_upper == 0:
        return result(upper, True, "The upper bound is an exact root.")
    # The Intermediate Value Theorem only guarantees a root if the signs differ.
    if (f_lower > 0) == (f_upper > 0):
        return result(None, False, "Invalid interval: f(a) and f(b) have the same sign, so no root is guaranteed.")

    for i in range(1, max_iter + 1):
        mid = (lower + upper) / 2          # x_new = (a + b) / 2
        f_mid = f(mid)
        error = (upper - lower) / 2        # the root is at most this far from mid
        history.append({"iteration": i, "lower": lower, "upper": upper,
                        "midpoint": mid, "f_mid": f_mid, "error": error})
        if f_mid == 0 or error < tol:
            return result(mid, True, f"Converged: interval half-width {error:.2e} < tolerance {tol:.0e}.")
        # Keep the half whose endpoints still have opposite signs.
        if (f_lower > 0) == (f_mid > 0):
            lower, f_lower = mid, f_mid
        else:
            upper = mid

    return result(None, False, f"Did not converge within {max_iter} iterations.")
