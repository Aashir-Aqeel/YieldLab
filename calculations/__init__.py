"""YieldLab calculation engine: solves the bond pricing equation with two numerical methods."""
from .bisection import bisection, find_bracket
from .bond import Bond, BondInputError, to_annual_percent
from .newton_raphson import newton_raphson

TOLERANCE = 1e-8        # on the periodic yield r (decimal), identical for both methods
MAX_ITERATIONS = 100

__all__ = ["solve_ytm", "BondInputError", "Bond", "bisection", "newton_raphson"]


def solve_ytm(data):
    """Validate inputs, run both methods on the same f(r), and compare them."""
    bond = Bond.from_dict(data)

    try:
        lower, upper = find_bracket(bond.f)
        bis = bisection(bond.f, lower, upper, TOLERANCE, MAX_ITERATIONS)
    except ValueError as exc:
        bis = {"root": None, "converged": False, "iterations": 0, "message": str(exc),
               "bracket": None, "history": []}
    nr = newton_raphson(bond.f, bond.f_prime, bond.initial_guess(), TOLERANCE, MAX_ITERATIONS)

    bis, nr = _summarize(bond, bis), _summarize(bond, nr)
    centre = next((m["periodic_yield"] for m in (nr, bis) if m["converged"]), bond.initial_guess())
    return {
        "bond": bond.to_dict(),
        "bisection": bis,
        "newton_raphson": nr,
        "comparison": _compare(bond, bis, nr),
        "price_curve": _price_curve(bond, centre),
        "settings": {"tolerance": TOLERANCE, "max_iterations": MAX_ITERATIONS},
    }


def _summarize(bond, res):
    r = res.pop("root")
    res["periodic_yield"] = r
    res["periodic_yield_percent"] = None if r is None else r * 100
    res["annual_ytm"] = None if r is None else to_annual_percent(r, bond.frequency)
    # Accuracy: how closely the solved yield reprices the bond, |P(r) − market price|.
    res["residual"] = None if r is None else abs(bond.f(r))
    return res


def _compare(bond, bis, nr):
    both = bis["converged"] and nr["converged"]
    out = {"both_converged": both, "ytm_difference": None, "ytm_difference_bp": None,
           "iteration_difference": abs(bis["iterations"] - nr["iterations"]),
           "fewer_iterations": None, "interpretation": []}
    notes = out["interpretation"]

    if not (bis["converged"] or nr["converged"]):
        notes.append("Neither method converged for these inputs. "
                     f"Bisection: {bis['message']} Newton-Raphson: {nr['message']}")
        return out
    if not both:
        ok, bad, bad_name = (bis, nr, "Newton-Raphson") if bis["converged"] else (nr, bis, "Bisection")
        notes.append(f"Only {'Bisection' if ok is bis else 'Newton-Raphson'} converged "
                     f"(YTM {ok['annual_ytm']:.4f}%). {bad_name} failed: {bad['message']}")
    else:
        diff = abs(bis["annual_ytm"] - nr["annual_ytm"])
        out["ytm_difference"], out["ytm_difference_bp"] = diff, diff * 100
        notes.append(f"Both methods converged to approximately the same YTM of {nr['annual_ytm']:.4f}%; "
                     f"the results differ by only {diff:.2e} percentage points.")
        b, n = bis["iterations"], nr["iterations"]
        if n < b:
            out["fewer_iterations"] = "newton_raphson"
            notes.append(f"Newton-Raphson required {b - n} fewer iterations in this calculation ({n} vs {b}), "
                         "because it follows the slope of the pricing curve toward the root, while the "
                         "Bisection Method provided a reliable interval-based approach that halves its "
                         "bracket every step.")
        elif b < n:
            out["fewer_iterations"] = "bisection"
            notes.append(f"Bisection required {n - b} fewer iterations in this calculation ({b} vs {n}).")
        else:
            out["fewer_iterations"] = "tie"
            notes.append(f"Both methods required the same number of iterations ({b}).")

    ytm = (nr if nr["converged"] else bis)["annual_ytm"]
    rate, status = bond.coupon_rate, bond.pricing_status
    relation = "above" if ytm > rate + 1e-6 else "below" if ytm < rate - 1e-6 else "equal to"
    expected = {"discount": "above", "premium": "below", "par": "equal to"}[status]
    verdict = "consistent with" if relation == expected else "unusual under"
    notes.append(f"The bond trades at {'par' if status == 'par' else 'a ' + status} "
                 f"(price {bond.market_price:,.2f} vs face {bond.face_value:,.2f}), and its YTM "
                 f"({ytm:.4f}%) is {relation} the {rate:g}% coupon rate, {verdict} bond pricing theory.")
    return out


def _price_curve(bond, centre_periodic, points=61):
    """Price–yield curve around the solution, for the chart (x = annual YTM %)."""
    centre = to_annual_percent(centre_periodic, bond.frequency)
    span = max(4.0, abs(centre) * 0.6)
    lo, hi = max(centre - span, -40.0), centre + span
    curve = []
    for i in range(points):
        annual = lo + (hi - lo) * i / (points - 1)
        curve.append({"annual_ytm": annual, "price": bond.price(annual / 100 / bond.frequency)})
    return curve
