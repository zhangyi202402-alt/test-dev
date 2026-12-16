import sys
import unittest


class SmokeTests(unittest.TestCase):
    def test_supported_python(self) -> None:
        self.assertGreaterEqual(sys.version_info, (3, 11))


if __name__ == "__main__":
    unittest.main()
