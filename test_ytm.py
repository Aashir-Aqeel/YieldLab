"""Self-check for the YieldLab engine and API. Run: python test_ytm.py"""
from app import app
from calculations import BondInputError, solve_ytm

KEYS = ["face_value", "market_price", "coupon_rate", "years", "frequency"]
CASES = [
    # (name, inputs, extra check on the annual YTM %)
    ("1 Discount, semi-annual", (1000, 950, 8, 5, 2), lambda y: y > 8),
    ("2 Par bond", (1000, 1000, 10, 5, 1), lambda y: abs(y - 10) < 1e-5),
    ("3 Premium, semi-annual", (1000, 1050, 6, 10, 2), lambda y: y < 6),
    # zero-coupon closed form: r = (FV/P)^(1/N) - 1
    ("4 Zero-coupon", (1000, 800, 0, 5, 1), lambda y: abs(y - ((1000 / 800) ** (1 / 5) - 1) * 100) < 1e-5),
]


def check_cases():
    print(f"{'Case':26}{'Bisection YTM':>16}{'iters':>7}{'Newton YTM':>16}{'iters':>7}{'|diff| (pp)':>14}")
    for name, values, extra in CASES:
        out = solve_ytm(dict(zip(KEYS, values)))
        b, n = out["bisection"], out["newton_raphson"]
        assert b["converged"] and n["converged"], name
        assert abs(b["annual_ytm"] - n["annual_ytm"]) < 1e-5, name   # same equation, same answer
        assert b["residual"] < 1e-4 and n["residual"] < 1e-4, name    # solved yield reprices the bond
        assert extra(n["annual_ytm"]), name
        print(f"{name:26}{b['annual_ytm']:>15.6f}%{b['iterations']:>7}{n['annual_ytm']:>15.6f}%"
              f"{n['iterations']:>7}{out['comparison']['ytm_difference']:>14.2e}")


def check_derivative():
    # Analytic f'(r) must match a central finite difference of f(r).
    from calculations.bond import Bond
    bond = Bond(1000, 950, 8, 5, 2)
    for r in (0.01, 0.05, 0.2):
        h = 1e-6
        numeric = (bond.f(r + h) - bond.f(r - h)) / (2 * h)
        assert abs(numeric - bond.f_prime(r)) < 1e-4 * abs(numeric), r
    print("derivative check: analytic f'(r) matches finite difference")


def check_edge_cases():
    # Negative yield (price above all undiscounted cash flows) still solves.
    out = solve_ytm(dict(zip(KEYS, (1000, 1300, 5, 5, 1))))
    assert out["bisection"]["converged"] and out["newton_raphson"]["converged"]
    assert out["newton_raphson"]["annual_ytm"] < 0
    bad = [
        ({"face_value": 1000, "market_price": -5, "coupon_rate": 8, "years": 5, "frequency": 2}, "market_price"),
        ({"face_value": 1000, "market_price": 950, "coupon_rate": 8, "years": 5, "frequency": 3}, "frequency"),
        ({"face_value": 1000, "market_price": 950, "coupon_rate": 8, "years": 2.3, "frequency": 1}, "years"),
        ({"face_value": 1000, "market_price": 950, "coupon_rate": 8, "frequency": 2}, "years"),
        ({"face_value": "abc", "market_price": 950, "coupon_rate": 8, "years": 5, "frequency": 2}, "face_value"),
        ({"face_value": 1000, "market_price": 950, "coupon_rate": 150, "years": 5, "frequency": 2}, "coupon_rate"),
    ]
    for data, field in bad:
        try:
            solve_ytm(data)
        except BondInputError as exc:
            assert exc.field == field, (data, exc.field)
        else:
            raise AssertionError(f"accepted invalid input {data}")
    print("edge cases: negative yield solved, invalid inputs rejected with field errors")


def check_api():
    client = app.test_client()
    assert client.get("/").status_code == 200
    ok = client.post("/api/calculate", json=dict(zip(KEYS, (1000, 950, 8, 5, 2))))
    assert ok.status_code == 200 and ok.json["newton_raphson"]["converged"]
    bad = client.post("/api/calculate", json={"face_value": 0})
    assert bad.status_code == 400 and bad.json["error"]["message"]
    assert client.post("/api/calculate", data="nope", content_type="text/plain").status_code == 400
    assert client.get("/api/calculate").status_code == 405
    print("API: 200 on valid input, 400 JSON errors on invalid input, 405 on wrong method")


if __name__ == "__main__":
    check_cases()
    check_derivative()
    check_edge_cases()
    check_api()
    print("\nAll checks passed.")
