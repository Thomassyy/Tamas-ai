import unittest
from types import SimpleNamespace

from risk_guards import xau_exposure_limit_reached, xau_position_limit_reached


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


if __name__ == "__main__":
    unittest.main()
