import unittest
from types import SimpleNamespace

from risk_guards import (
    valid_risk_snapshot,
    xau_exposure_limit_reached,
    xau_position_limit_reached,
)


class XauExposureLimitTests(unittest.TestCase):
    def test_blocks_when_five_positions_are_open(self):
        positions = [SimpleNamespace(symbol="XAUUSD") for _ in range(5)]
        self.assertTrue(xau_exposure_limit_reached(positions, [], 5))

    def test_positions_and_pending_orders_share_one_limit(self):
        positions = [SimpleNamespace(symbol="XAUUSD") for _ in range(3)]
        orders = [SimpleNamespace(symbol="XAUUSD") for _ in range(2)]
        self.assertTrue(xau_exposure_limit_reached(positions, orders, 5))

    def test_other_symbols_do_not_consume_xau_limit(self):
        positions = [SimpleNamespace(symbol="EURUSD") for _ in range(4)]
        orders = [SimpleNamespace(symbol="XAUUSD") for _ in range(4)]
        self.assertFalse(xau_exposure_limit_reached(positions, orders, 5))

    def test_below_limit_is_allowed(self):
        positions = [SimpleNamespace(symbol="XAUUSD") for _ in range(2)]
        orders = [SimpleNamespace(symbol="XAUUSD") for _ in range(2)]
        self.assertFalse(xau_exposure_limit_reached(positions, orders, 5))

    def test_invalid_limit_fails_closed(self):
        with self.assertRaises(ValueError):
            xau_exposure_limit_reached([], [], 0)

    def test_legacy_position_guard_remains_compatible(self):
        positions = [SimpleNamespace(symbol="XAUUSD")]
        self.assertTrue(xau_position_limit_reached(positions, 1))


class RiskSnapshotValidationTests(unittest.TestCase):
    def test_valid_buy_pending_stop_is_below_entry(self):
        self.assertTrue(valid_risk_snapshot("BUY", 2500, 2490, 0.1, True))

    def test_valid_sell_pending_stop_is_above_entry(self):
        self.assertTrue(valid_risk_snapshot("SELL", 2500, 2510, 0.1, True))

    def test_pending_stop_on_wrong_side_is_rejected(self):
        self.assertFalse(valid_risk_snapshot("BUY", 2500, 2510, 0.1, True))
        self.assertFalse(valid_risk_snapshot("SELL", 2500, 2490, 0.1, True))

    def test_open_position_may_have_profit_protecting_stop(self):
        self.assertTrue(valid_risk_snapshot("BUY", 2500, 2510, 0.1, False))
        self.assertTrue(valid_risk_snapshot("SELL", 2500, 2490, 0.1, False))

    def test_missing_equal_or_non_finite_risk_inputs_are_rejected(self):
        self.assertFalse(valid_risk_snapshot("BUY", 2500, 0, 0.1))
        self.assertFalse(valid_risk_snapshot("BUY", 2500, 2500, 0.1))
        self.assertFalse(valid_risk_snapshot("BUY", float("nan"), 2490, 0.1))
        self.assertFalse(valid_risk_snapshot("BUY", 2500, 2490, float("inf")))

    def test_unknown_direction_is_rejected(self):
        self.assertFalse(valid_risk_snapshot("UNKNOWN", 2500, 2490, 0.1))


if __name__ == "__main__":
    unittest.main()
