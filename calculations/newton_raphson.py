"""Newton-Raphson method (tangent-line root finding), implemented from first principles."""
import math


def newton_raphson(f, f_prime, x0, tol=1e-8, max_iter=100,
                   min_derivative=1e-12, lower_limit=-1.0, divergence_limit=1e6):
    """Solve f(x) = 0 starting from x0 using x_new = x − f(x)/f'(x).

    Returns dict(root, converged, iterations, message, initial_guess, history).
    """
    history = []

    def result(root, converged, message):
        return {"root": root, "converged": converged, "iterations": len(history),
                "message": message, "initial_guess": x0, "history": history}

    x = x0
    for i in range(1, max_iter + 1):
        try:
            fx, dfx = f(x), f_prime(x)
        except (OverflowError, ValueError, ZeroDivisionError):
            return result(None, False, f"Diverged: the function could not be evaluated at r = {x:.6g}.")

        # A flat tangent never crosses zero, so the Newton step is undefined.
        if abs(dfx) < min_derivative:
            return result(None, False, f"Derivative too close to zero (|f'| = {abs(dfx):.2e}) at r = {x:.6g}.")

        x_new = x - fx / dfx               # x_new = x_old − f(x)/f'(x)
        if not math.isfinite(x_new) or abs(x_new) > divergence_limit:
            return result(None, False, "Diverged: the yield estimate grew without bound.")

        error = abs(x_new - x)
        history.append({"iteration": i, "r": x, "f": fx, "f_prime": dfx,
                        "r_new": x_new, "error": error})

        # (1 + r) must stay positive or the discount factors are meaningless.
        if x_new <= lower_limit:
            return result(None, False, f"Invalid yield: estimate {x_new:.4g} fell to or below −100% per period.")
        if error < tol:
            return result(x_new, True, f"Converged: step size {error:.2e} < tolerance {tol:.0e}.")
        x = x_new

    return result(None, False, f"Did not converge within {max_iter} iterations.")
