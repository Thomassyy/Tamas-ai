"""Fail-closed MT5 account-mode classification for LIVE execution."""


def account_mode_name(value):
    """Return a stable account mode label; unknown or malformed values fail closed."""
    try:
        mode = int(value)
    except (TypeError, ValueError, OverflowError):
        return "UNKNOWN"
    return {0: "DEMO", 1: "CONTEST", 2: "REAL"}.get(mode, "UNKNOWN")


def is_real_account_mode(value):
    """Only MT5 ACCOUNT_TRADE_MODE_REAL (2) is accepted for LIVE execution."""
    return account_mode_name(value) == "REAL"
