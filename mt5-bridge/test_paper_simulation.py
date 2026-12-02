import unittest

from paper_simulation import simulate_xau_preflight


def valid_snapshot(**overrides):
    data = {
        "symbol": "XAUUSD",
        "direction": "BUY",
        "bid": 2000.0,
        "ask": 2000.2,
        "entry": 2000.2,
        "stop_loss": 1990.0,
        "take_profit": 2020.6,
        "balance": 10000.0,
        "risk_percent": 0.5,
        "daily_loss_percent": 0.0,
        "required_margin": 100.0,
        "free_margin": 1000.0,
        "quote_time": 1000.0,
        "now": 1000.0,
        "max_spread": 0.8,
        "positions": [],
    }
    data.update(overrides)
    return data


class PaperSimulationTests(unittest.TestCase):
    def test_valid_plan_is_approved_but_never_executed(self):
        result = simulate_xau_preflight(valid_snapshot())
        self.assertTrue(result["approved"])
        self.assertEqual(result["mode"], "PAPER_SIMULATION")
        self.assertFalse(result["executed"])
        self.assertFalse(result["order_sent"])
        self.assertTrue(all(check["passed"] for check in result["checks"]))

    def test_mismatched_entry_price_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(entry=1500.0))
        self.assertFalse(result["approved"])
        self.assertFalse(result["executed"])
        entry_check = next(c for c in result["checks"] if c["name"] == "Belépési ár")
        self.assertFalse(entry_check["passed"])

    def test_layered_entries_allow_second_through_fifth_position(self):
        positions = []
        for _ in range(5):
            result = simulate_xau_preflight(valid_snapshot(positions=positions))
            self.assertTrue(result["approved"])
            positions.append({"symbol": "XAUUSD", "risk_percent": 0.5})
        blocked = simulate_xau_preflight(valid_snapshot(positions=positions))
        self.assertFalse(blocked["approved"])
        self.assertFalse(blocked["executed"])
        exposure = next(c for c in blocked["checks"] if c["name"] == "Ötös XAUUSD rétegkorlát")
        self.assertFalse(exposure["passed"])

    def test_fifth_entry_is_allowed_when_only_four_xau_positions_exist(self):
        positions = [{"symbol": "XAUUSD", "risk_percent": 0.5} for _ in range(4)]
        result = simulate_xau_preflight(valid_snapshot(positions=positions))
        self.assertTrue(result["approved"])

    def test_pending_xau_orders_share_the_five_layer_cap(self):
        result = simulate_xau_preflight(valid_snapshot(
            positions=[{"symbol": "XAUUSD", "risk_percent": 0.5} for _ in range(3)],
            pending_orders=[{"symbol": "XAUUSD", "risk_percent": 0.5} for _ in range(2)]
        ))
        self.assertFalse(result["approved"])

    def test_other_symbol_does_not_consume_xau_layer_limit(self):
        result = simulate_xau_preflight(valid_snapshot(
            positions=[{"symbol": "EURUSD", "risk_percent": 0.5}]
        ))
        self.assertTrue(result["approved"])

    def test_stale_quote_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(now=1031.0))
        self.assertFalse(result["approved"])
        self.assertFalse(next(c for c in result["checks"] if c["name"] == "Árfrissesség")["passed"])

    def test_wide_spread_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(ask=2001.5, entry=2001.5, take_profit=2022.0))
        self.assertFalse(result["approved"])
        self.assertFalse(next(c for c in result["checks"] if c["name"] == "Spread")["passed"])

    def test_risk_above_one_percent_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(risk_percent=1.01))
        self.assertFalse(result["approved"])

    def test_reward_risk_below_two_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(take_profit=2015.0))
        self.assertFalse(result["approved"])

    def test_daily_loss_limit_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(daily_loss_percent=5.0))
        self.assertFalse(result["approved"])

    def test_insufficient_margin_reserve_is_rejected(self):
        result = simulate_xau_preflight(valid_snapshot(required_margin=850.0, free_margin=1000.0))
        self.assertFalse(result["approved"])

    def test_sell_plan_uses_correct_stop_and_target_sides(self):
        result = simulate_xau_preflight(valid_snapshot(
            direction="SELL", entry=2000.0, stop_loss=2010.0, take_profit=1980.0
        ))
        self.assertTrue(result["approved"])

    def test_invalid_position_snapshot_fails_closed(self):
        result = simulate_xau_preflight(valid_snapshot(positions=None))
        self.assertFalse(result["approved"])
        self.assertFalse(result["executed"])


if __name__ == "__main__":
    unittest.main()
