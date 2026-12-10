# YieldLab — Bond Yield to Maturity Calculator

A Flask web app that calculates a bond's **Yield to Maturity (YTM)** with two numerical methods written from scratch in Python:
the **Bisection Method** and the **Newton-Raphson Method**. Built for an Advanced Mathematics for Finance course.

## Run it

```bash
pip install -r requirements.txt
python app.py
```

Open <http://127.0.0.1:5000>. The page loads fonts, Chart.js, KaTeX and Lucide icons from CDNs, so it needs an internet connection the first time.

Run the self-check (engine, derivative, edge cases, API):

```bash
python test_ytm.py
```

## Project structure

```
yieldlab/
├── app.py                     Flask routes: GET /, POST /api/calculate
├── requirements.txt
├── test_ytm.py                assert-based checks for all test cases + API
├── calculations/
│   ├── __init__.py            solve_ytm(): runs both methods, builds the comparison
│   ├── bond.py                pricing equation P(r), f(r), f'(r), input validation
│   ├── bisection.py           bracket search + bisection
│   └── newton_raphson.py      Newton-Raphson with safeguards
├── templates/index.html
└── static/
    ├── css/style.css
    ├── js/script.js           UI only: calls the API, renders results/charts/CSV
    └── images/logo.svg
```

## The mathematics

Bond price at periodic yield r (decimal):

```
P(r) = Σ_{t=1..N} C/(1+r)^t + FV/(1+r)^N        C = FV × coupon% / m,  N = years × m
```

Both methods solve the same equation, `f(r) = P(r) − P_market = 0`. Newton-Raphson also uses the analytic derivative

```
f'(r) = −Σ_{t=1..N} t·C/(1+r)^(t+1) − N·FV/(1+r)^(N+1)
```

The test suite checks this derivative against a finite difference. Annual nominal YTM = `r × m × 100`.

| | Bisection | Newton-Raphson |
|---|---|---|
| Start | bracket [0, 1] per period, widened automatically (negative yields down to −90%/period) | approximate-YTM formula `(C + (FV−P)/N) / ((FV+P)/2)` |
| Update | `c = (a+b)/2`, keep the half with the sign change | `r ← r − f(r)/f'(r)` |
| Stop | `(b−a)/2 < 1e-8` | `|Δr| < 1e-8` |
| Safeguards | sign check on the interval, 100-iteration cap | near-zero derivative, yield ≤ −100%, divergence, 100-iteration cap |

## API

`POST /api/calculate`

```json
{ "face_value": 1000, "market_price": 950, "coupon_rate": 8, "years": 5, "frequency": 2 }
```

The response holds `bond` (C, N, discount/premium/par), `bisection` and `newton_raphson` (annual YTM, periodic yield, iterations, convergence, residual |P(r) − P|, full iteration history), `comparison` (absolute difference and a generated interpretation), `price_curve`, and `settings`.
Invalid input returns `400` with `{"error": {"status", "message", "field"}}`.

## Test results

Output of `python test_ytm.py`, with tolerance 1e-8 on the periodic yield:

| Case | Inputs (FV, P, coupon, years, m) | Bisection YTM | Iter. | Newton YTM | Iter. | \|diff\| (pp) | Expectation |
|---|---|---|---|---|---|---|---|
| 1 Discount | 1000, 950, 8%, 5, 2 | 9.272261% | 27 | 9.272261% | 3 | 1.22e-07 | YTM > coupon ✓ |
| 2 Par | 1000, 1000, 10%, 5, 1 | 10.000000% | 27 | 10.000000% | 1 | 1.49e-07 | YTM = coupon ✓ |
| 3 Premium | 1000, 1050, 6%, 10, 2 | 5.347939% | 27 | 5.347940% | 3 | 1.06e-06 | YTM < coupon ✓ |
| 4 Zero-coupon | 1000, 800, 0%, 5, 1 | 4.563955% | 27 | 4.563955% | 3 | 4.15e-08 | matches closed form (1000/800)^(1/5) − 1 = 4.563955% ✓ |

Notes:
- In case 2, Newton-Raphson takes 1 iteration because at par the approximate-YTM starting guess equals the coupon rate, which is already the root.
- The tests also cover a negative-yield bond (price above all undiscounted cash flows) and rejection of invalid inputs: negative price, frequency 3, a non-integer number of periods, a missing field, non-numeric text, and a coupon over 100%.
