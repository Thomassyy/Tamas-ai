"""Pure, side-effect-free XAUUSD preflight simulation.

This module deliberately has no MetaTrader5 import and cannot submit, modify,
or close broker orders. It checks a supplied snapshot only.
"""
from math import isfinite


def simulate_xau_preflight(snapshot):
    """Evaluate a proposed XAUUSD order against a supplied market/account snapshot."""
    def number(key):
        try:
            value = float(snapshot.get(key))
        except (TypeError, ValueError):
            return None
        return value if isfinite(value) else None

    symbol = str(snapshot.get("symbol", "")).upper()
    direction = str(snapshot.get("direction", "")).upper()
    bid, ask = number("bid"), number("ask")
    entry, sl, tp = number("entry"), number("stop_loss"), number("take_profit")
    balance, risk_pct = number("balance"), number("risk_percent")
    daily_loss = number("daily_loss_percent")
    required_margin, free_margin = number("required_margin"), number("free_margin")
    quote_time, now = number("quote_time"), number("now")
    max_spread = number("max_spread")
    positions = snapshot.get("positions", [])

    checks = []

    def add(name, passed, detail):
        checks.append({"name": name, "passed": bool(passed), "detail": detail})

    add("Instrumentum", symbol == "XAUUSD", "Csak XAUUSD engedélyezett.")
    add("Irány", direction in ("BUY", "SELL"), "BUY vagy SELL szükséges.")
    add("Számlaegyenleg", balance is not None and balance > 0, "Pozitív, érvényes egyenleg szükséges.")

    quote_ok = (
        bid is not None and ask is not None and bid > 0 and ask >= bid
        and quote_time is not None and now is not None
        and 0 <= now - quote_time <= 30
    )
    add("Árfrissesség", quote_ok, "A bid/ask árnak érvényesnek és legfeljebb 30 másodpercesnek kell lennie.")

    spread_ok = (
        quote_ok and max_spread is not None and max_spread > 0
        and ask - bid <= max_spread
    )
    add("Spread", spread_ok, "A spread nem lépheti túl a beállított korlátot.")

    price = ask if direction == "BUY" else bid
    levels_ok = (
        entry is not None and sl is not None and tp is not None
        and entry > 0 and sl > 0 and tp > 0
        and ((direction == "BUY" and sl < price < tp)
             or (direction == "SELL" and tp < price < sl))
    )
    add("SL/TP irány", levels_ok, "A Stop Loss és Take Profit a piaci ár megfelelő oldalán legyen.")

    rr_ok = False
    if levels_ok:
        risk_distance = price - sl if direction == "BUY" else sl - price
        reward_distance = tp - price if direction == "BUY" else price - tp
        rr_ok = risk_distance > 0 and reward_distance / risk_distance >= 2 - 1e-9
    add("Kockázat/hozam", rr_ok, "Legalább 1:2 R:R szükséges.")

    risk_ok = risk_pct is not None and 0 < risk_pct <= 1
    add("Egyedi kockázat", risk_ok, "Ügyletenként legfeljebb 1% kockázat engedélyezett.")

    positions_ok = isinstance(positions, list) and len(positions) <= 50
    xau_count = sum(
        1 for position in positions
        if isinstance(position, dict) and str(position.get("symbol", "")).upper() == "XAUUSD"
    ) if positions_ok else 0
    add("Egy nyitott XAUUSD pozíció", positions_ok and xau_count == 0,
        "Már nyitott XAUUSD pozíció vagy hiányos pozíciólista esetén új belépés tiltva.")

    existing_risk_ok = positions_ok and all(
        isinstance(position, dict)
        and isinstance(position.get("risk_percent"), (int, float))
        and isfinite(float(position["risk_percent"]))
        and 0 <= float(position["risk_percent"]) <= 1
        for position in positions
    )
    existing_risk = sum(float(p["risk_percent"]) for p in positions) if existing_risk_ok else float("inf")
    total_risk_ok = (
        existing_risk_ok and risk_ok
        and existing_risk + risk_pct <= 5
    )
    add("Összesített kockázat", total_risk_ok, "Az összesített nyitott kockázat legfeljebb 5% lehet.")

    daily_ok = daily_loss is not None and daily_loss < 5
    add("Napi veszteséglimit", daily_ok, "Az 5%-os napi veszteséglimit elérésekor nincs új belépés.")

    margin_ok = (
        required_margin is not None and free_margin is not None
        and required_margin > 0 and free_margin > 0
        and required_margin <= free_margin * 0.8
    )
    add("Fedezeti tartalék", margin_ok, "A szükséges fedezet legfeljebb a szabad fedezet 80%-a lehet.")

    approved = all(check["passed"] for check in checks)
    return {
        "mode": "PAPER_SIMULATION",
        "approved": approved,
        "executed": False,
        "order_sent": False,
        "checks": checks,
        "message": (
            "A szimulált előellenőrzés minden feltételt teljesített; megbízás nem került elküldésre."
            if approved else
            "A szimuláció elutasította a tervet; megbízás nem került elküldésre."
        ),
    }
