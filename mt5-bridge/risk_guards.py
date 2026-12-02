"""Fail-closed exposure and stop-loss snapshot guards."""

import math


def valid_risk_snapshot(direction, entry, stop, volume, require_adverse_stop=False):
    """Validate finite positive MT5 risk inputs and, for pending orders, an adverse SL."""
    try:
        side = str(direction).upper()
        entry_value, stop_value, volume_value = float(entry), float(stop), float(volume)
    except (TypeError, ValueError, OverflowError):
        return False
    if side not in ("BUY", "SELL"):
        return False
    if not all(math.isfinite(value) and value > 0 for value in (entry_value, stop_value, volume_value)):
        return False
    if math.isclose(entry_value, stop_value, rel_tol=0.0, abs_tol=1e-12):
        return False
    if require_adverse_stop:
        return stop_value < entry_value if side == "BUY" else stop_value > entry_value
    return True


def xau_position_limit_reached(positions, max_positions=1):
    """Return True when the configured maximum number of open XAUUSD positions is reached."""
    if not isinstance(max_positions, int) or max_positions < 1:
        raise ValueError("max_positions must be a positive integer")
    count = sum(
        1 for position in positions
        if str(getattr(position, "symbol", "")).upper() == "XAUUSD"
    )
    return count >= max_positions


def xau_exposure_limit_reached(positions, pending_orders, max_positions=5):
    """Count open XAUUSD positions and pending XAUUSD orders against one shared cap."""
    if not isinstance(max_positions, int) or max_positions < 1:
        raise ValueError("max_positions must be a positive integer")
    position_count = sum(
        1 for position in positions
        if str(getattr(position, "symbol", "")).upper() == "XAUUSD"
    )
    pending_count = sum(
        1 for order in pending_orders
        if str(getattr(order, "symbol", "")).upper() == "XAUUSD"
    )
    return position_count + pending_count >= max_positions
