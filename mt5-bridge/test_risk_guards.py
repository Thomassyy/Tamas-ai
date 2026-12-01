import unittest
from types import SimpleNamespace

from risk_guards import xau_position_limit_reached


class XauPositionLimitTests(unittest.TestCase):
    def test_allows_entry_when_no_xau_position_is_open(self):
        self.assertFalse(xau_position_limit_reached([], max_positions=1))

    def test_blocks_entry_when_one_xau_position_is_open(self):
        positions = [SimpleNamespace(symbol="XAUUSD")]
        self.assertTrue(xau_position_limit_reached(positions, max_positions=1))

    def test_other_symbols_do_not_consume_xau_position_limit(self):
        positions = [SimpleNamespace(symbol="EURUSD")]
        self.assertFalse(xau_position_limit_reached(positions, max_positions=1))

    def test_symbol_comparison_is_case_insensitive(self):
        positions = [SimpleNamespace(symbol="xauusd")]
        self.assertTrue(xau_position_limit_reached(positions, max_positions=1))

    def test_invalid_limit_fails_closed(self):
        with self.assertRaises(ValueError):
            xau_position_limit_reached([], max_positions=0)


if __name__ == "__main__":
    unittest.main()
