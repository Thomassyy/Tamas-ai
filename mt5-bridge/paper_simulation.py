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
    entry_ok = (
        entry is not None and price is not None and entry > 0
        and abs(entry - price) <= 1e-9
    )
    add("Belépési ár", entry_ok,
        "Piaci BUY esetén a belépési árnak az aktuális ask, SELL esetén az aktuális bid árral kell egyeznie.")

    levels_ok = (
        entry_ok and sl is not None and tp is not None
        and sl > 0 and tp > 0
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

    pending_orders = snapshot.get("pending_orders", [])
    positions_ok = isinstance(positions, list) and len(positions) <= 50
    pending_ok = isinstance(pending_orders, list) and len(pending_orders) <= 50
    xau_position_count = sum(
        1 for position in positions
        if isinstance(position, dict) and str(position.get("symbol", "")).upper() == "XAUUSD"
    ) if positions_ok else 0
    xau_pending_count = sum(
        1 for order in pending_orders
        if isinstance(order, dict) and str(order.get("symbol", "")).upper() == "XAUUSD"
    ) if pending_ok else 0
    exposure_ok = (
        positions_ok and pending_ok
        and xau_position_count + xau_pending_count < 5
        and all(isinstance(item, dict) for item in positions)
        and all(isinstance(item, dict) for item in pending_orders)
    )
    add("Ötös XAUUSD rétegkorlát", exposure_ok,
        "Legfeljebb 5 nyitott XAUUSD pozíció és függő megbízás együtt; az ötödik még engedélyezett.")

    def valid_existing_risk(item):
        value = item.get("risk_percent") if isinstance(item, dict) else None
        return isinstance(value, (int, float)) and isfinite(float(value)) and 0 <= float(value) <= 1

    existing_items = positions + pending_orders if positions_ok and pending_ok else []
    existing_risk_ok = positions_ok and pending_ok and all(valid_existing_risk(item) for item in existing_items)
    existing_risk = sum(float(item["risk_percent"]) for item in existing_items) if existing_risk_ok else float("inf")
    total_risk_ok = existing_risk_ok and risk_ok and existing_risk + risk_pct <= 5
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
