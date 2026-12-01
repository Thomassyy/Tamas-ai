import unittest

from account_policy import account_mode_name, is_real_account_mode


class AccountPolicyTests(unittest.TestCase):
    def test_real_account_is_accepted(self):
        self.assertTrue(is_real_account_mode(2))
        self.assertEqual(account_mode_name(2), "REAL")

    def test_demo_and_contest_accounts_are_rejected(self):
        self.assertFalse(is_real_account_mode(0))
        self.assertFalse(is_real_account_mode(1))
        self.assertEqual(account_mode_name(0), "DEMO")
        self.assertEqual(account_mode_name(1), "CONTEST")

    def test_missing_or_invalid_mode_fails_closed(self):
        for value in (None, "", "unknown", 3, -1):
            self.assertFalse(is_real_account_mode(value))
            self.assertEqual(account_mode_name(value), "UNKNOWN")


if __name__ == "__main__":
    unittest.main()
