import math
import subprocess
import sys
import unittest

from timestamp_tool import format_timestamp


class FormatTimestampTests(unittest.TestCase):
    def test_epoch_in_shanghai(self) -> None:
        self.assertEqual(format_timestamp(0), "1970-01-01T08:00:00+08:00")

    def test_known_timestamp(self) -> None:
        self.assertEqual(
            format_timestamp(1735689600), "2025-01-01T08:00:00+08:00"
        )

    def test_rejects_bool_and_text(self) -> None:
        with self.assertRaises(TypeError):
            format_timestamp(True)
        with self.assertRaises(TypeError):
            format_timestamp("0")  # type: ignore[arg-type]

    def test_rejects_non_finite_values(self) -> None:
        for value in (math.nan, math.inf, -math.inf):
            with self.subTest(value=value), self.assertRaises(ValueError):
                format_timestamp(value)

    def test_cli(self) -> None:
        result = subprocess.run(
            [sys.executable, "-m", "timestamp_tool", "0"],
            check=True,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.stdout.strip(), "1970-01-01T08:00:00+08:00")


if __name__ == "__main__":
    unittest.main()
