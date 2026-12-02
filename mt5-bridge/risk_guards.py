"""Fail-closed exposure guards for XAUUSD positions and pending orders."""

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
