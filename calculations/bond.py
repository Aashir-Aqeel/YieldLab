"""Bond pricing model: the single equation that both root-finders solve.

Unit convention (kept identical everywhere in the engine):
    * every yield inside this module is the PERIODIC yield r as a DECIMAL
      (0.045 means 4.5% per coupon period);
    * the coupon rate arrives from the user as an ANNUAL PERCENTAGE (8 means 8%)
      and is converted to a decimal exactly once, in Bond.__init__;
    * conversion back to an annual percentage happens only in to_annual_percent().
"""
import math

FREQUENCIES = {1: "Annual", 2: "Semi-Annual", 4: "Quarterly"}
MAX_YEARS = 50          # keeps N <= 200, so (1+r)^-N stays inside float range
MAX_AMOUNT = 1e12


class BondInputError(ValueError):
    """Invalid user input. `field` names the offending input so the UI can flag it."""

    def __init__(self, field, message):
        super().__init__(message)
        self.field = field


def _number(data, field, label):
    value = data.get(field)
    if value is None or value == "" or isinstance(value, bool):
        raise BondInputError(field, f"{label} is required.")
    try:
        value = float(value)
    except (TypeError, ValueError):
        raise BondInputError(field, f"{label} must be a number.") from None
    if not math.isfinite(value):
        raise BondInputError(field, f"{label} must be a finite number.")
    return value


def to_annual_percent(periodic_yield, frequency):
    """Annual nominal YTM (%) = periodic yield × coupon frequency × 100."""
    return periodic_yield * frequency * 100


class Bond:
    def __init__(self, face_value, market_price, coupon_rate, years, frequency):
        self.face_value = face_value
        self.market_price = market_price
        self.coupon_rate = coupon_rate            # annual, in percent
        self.years = years
        self.frequency = frequency
        # C = FV × (annual coupon rate as a decimal) / m
        self.coupon = face_value * (coupon_rate / 100) / frequency
        # N = years × m
        self.periods = round(years * frequency)

    @classmethod
    def from_dict(cls, data):
        if not isinstance(data, dict):
            raise BondInputError(None, "Request body must be a JSON object.")
        face = _number(data, "face_value", "Face value")
        price = _number(data, "market_price", "Market price")
        rate = _number(data, "coupon_rate", "Coupon rate")
        years = _number(data, "years", "Years to maturity")
        freq = _number(data, "frequency", "Coupon frequency")

        if not 0 < face <= MAX_AMOUNT:
            raise BondInputError("face_value", "Face value must be greater than 0.")
        if not 0 < price <= MAX_AMOUNT:
            raise BondInputError("market_price", "Market price must be greater than 0.")
        if not 0 <= rate <= 100:
            raise BondInputError("coupon_rate", "Coupon rate must be between 0% and 100%.")
        if not 0 < years <= MAX_YEARS:
            raise BondInputError("years", f"Years to maturity must be between 0 and {MAX_YEARS}.")
        if freq not in FREQUENCIES:
            raise BondInputError("frequency", "Coupon frequency must be 1 (annual), 2 (semi-annual) or 4 (quarterly).")
        freq = int(freq)
        periods = years * freq
        if abs(periods - round(periods)) > 1e-9:
            raise BondInputError(
                "years",
                f"Years × frequency must give a whole number of coupon periods "
                f"({years:g} × {freq} = {periods:g}). Try e.g. 2.5 years with semi-annual coupons.",
            )
        return cls(face, price, rate, years, freq)

    # ---- the pricing equation -------------------------------------------

    def price(self, r):
        """P(r) = Σ_{t=1..N} C/(1+r)^t + FV/(1+r)^N"""
        if r <= -1:
            raise ValueError("Periodic yield must be greater than -100%.")
        v = 1 / (1 + r)  # one-period discount factor; v**t underflows to 0 safely for large r
        coupons = sum(self.coupon * v**t for t in range(1, self.periods + 1))
        return coupons + self.face_value * v**self.periods

    def f(self, r):
        """f(r) = P(r) − market price. The YTM is the root f(r) = 0."""
        return self.price(r) - self.market_price

    def f_prime(self, r):
        """f'(r) = −Σ t·C/(1+r)^(t+1) − N·FV/(1+r)^(N+1)

        Derivation: d/dr (1+r)^(−t) = −t·(1+r)^(−t−1); the market price is a constant.
        """
        if r <= -1:
            raise ValueError("Periodic yield must be greater than -100%.")
        v = 1 / (1 + r)
        coupons = sum(t * self.coupon * v ** (t + 1) for t in range(1, self.periods + 1))
        return -coupons - self.periods * self.face_value * v ** (self.periods + 1)

    def initial_guess(self):
        """Approximate-YTM formula, per period: (C + (FV − P)/N) / ((FV + P)/2).

        A standard textbook estimate, so Newton-Raphson starts near the root.
        Clipped at −50% per period so the first estimate is always a valid yield.
        """
        guess = (self.coupon + (self.face_value - self.market_price) / self.periods) / (
            (self.face_value + self.market_price) / 2
        )
        return max(guess, -0.5)

    @property
    def pricing_status(self):
        if math.isclose(self.market_price, self.face_value, rel_tol=1e-12):
            return "par"
        return "discount" if self.market_price < self.face_value else "premium"

    def to_dict(self):
        return {
            "face_value": self.face_value,
            "market_price": self.market_price,
            "coupon_rate": self.coupon_rate,
            "years": self.years,
            "frequency": self.frequency,
            "frequency_label": FREQUENCIES[self.frequency],
            "coupon_payment": self.coupon,
            "periods": self.periods,
            "total_cash_flows": self.coupon * self.periods + self.face_value,
            "pricing_status": self.pricing_status,
        }
