def xau_position_limit_reached(positions, max_positions=1):
    """Return True when the configured maximum number of open XAUUSD positions is reached."""
    if not isinstance(max_positions, int) or max_positions < 1:
        raise ValueError("max_positions must be a positive integer")
    count = sum(1 for position in positions
                if str(getattr(position, "symbol", "")).upper() == "XAUUSD")
    return count >= max_positions
