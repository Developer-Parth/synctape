"""Run with python3 python/demo.py while npm start is running."""

import os
from synctape import Tape


def main() -> None:
    tape = Tape.create("Python handoff", port=int(os.environ.get("PORT", "4317")))
    scheduler = tape.agent("Scheduler")
    desk = tape.agent("Support")
    key = "booking/1042"
    desk.write(key, {"status": "pending"}, expected=0)
    held = scheduler.read(key)
    scheduler.capture(
        "Check calendar", {"slot": "14:30"},
        lambda: {"available": True, "internal": "omitted"},
        lambda result: {"available": result["available"]},
    )
    scheduler.checkpoint("Save pending confirmation", {"expected": held["version"]})
    desk.write(key, {"status": "cancelled"}, expected=1)
    outcome = scheduler.write(key, {"status": "confirmed"}, expected=held["version"])
    print("Run", tape.id)
    print("Scheduler", outcome["status"], "Stored", outcome["value"]["status"])
    assert outcome["status"] == "blocked"
    assert outcome["value"]["status"] == "cancelled"


if __name__ == "__main__":
    main()
