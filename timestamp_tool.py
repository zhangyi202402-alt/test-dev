"""Convert Unix timestamps to Asia/Shanghai ISO 8601 strings."""

from __future__ import annotations

import math
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

SHANGHAI = ZoneInfo("Asia/Shanghai")


def format_timestamp(seconds: int | float) -> str:
    """Return *seconds* as an Asia/Shanghai ISO 8601 timestamp."""
    if isinstance(seconds, bool) or not isinstance(seconds, (int, float)):
        raise TypeError("seconds must be an int or float")
    if not math.isfinite(seconds):
        raise ValueError("seconds must be finite")
    return datetime.fromtimestamp(seconds, tz=SHANGHAI).isoformat()


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        print("usage: python -m timestamp_tool <unix-seconds>", file=sys.stderr)
        return 2
    try:
        value = int(args[0])
    except ValueError:
        try:
            value = float(args[0])
        except ValueError:
            print(f"invalid timestamp: {args[0]!r}", file=sys.stderr)
            return 2
    try:
        print(format_timestamp(value))
    except (OverflowError, OSError, ValueError) as exc:
        print(f"invalid timestamp: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
