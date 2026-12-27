"""SyncTape's local HTTP client for Python 3.10+. Uses only the standard library."""

from __future__ import annotations

import json
import re
import time
import uuid
from collections.abc import Callable
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPException
from typing import Any, TypeVar

T = TypeVar("T")
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}")
_LIMIT = 2 * 1024 * 1024


class RecordingError(RuntimeError):
    """A server rejection or an ambiguous transport failure. No automatic resend."""

    def __init__(self, status: int | None, message: str):
        super().__init__(message)
        self.status = status


def _validate(value: Any, depth: int = 0) -> None:
    if depth > 32:
        raise ValueError("Recording is too deeply nested")
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str) or key == "__proto__" or "\0" in key:
                raise ValueError("Invalid JSON field name")
            _validate(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            _validate(item, depth + 1)
    elif isinstance(value, int):
        if abs(value) > 2**53 - 1:
            raise ValueError("Store large integer identifiers as strings")
    elif value is not None and not isinstance(value, (str, float)):
        raise TypeError("Recording data must contain only JSON values")


def _encode(value: Any) -> bytes:
    _validate(value)
    data = json.dumps(
        value, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode("utf-8")
    if len(data) > _LIMIT:
        raise ValueError("Request exceeds the 2 MiB limit")
    return data


class Tape:
    """A handle to one run on a loopback SyncTape server."""

    def __init__(self, run_id: str, port: int = 4317):
        if not isinstance(run_id, str) or not _ID.fullmatch(run_id):
            raise ValueError("Invalid run ID")
        if type(port) is not int or not 1 <= port <= 65535:
            raise ValueError("Invalid local server port")
        self.id = run_id
        self.port = port
        self._path = "/api/runs/" + run_id

    def _request(self, path: str, data: dict | None = None) -> dict:
        body = _encode(data) if data is not None else None
        conn = HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request(
                "POST" if body is not None else "GET", path, body,
                headers={"Content-Type": "application/json"},
            )
            response = conn.getresponse()
            if response.status not in (200, 201):
                raise RecordingError(
                    response.status, f"SyncTape returned HTTP {response.status}"
                )
            result = json.loads(response.read())
            if not isinstance(result, dict):
                raise RecordingError(response.status, "Unexpected response format")
            return result
        except (OSError, HTTPException, ValueError) as exc:
            raise RecordingError(
                None, "Could not confirm the response. Inspect the run before retrying."
            ) from exc
        finally:
            conn.close()

    @classmethod
    def create(cls, name: str, *, port: int = 4317, run_id: str | None = None) -> Tape:
        tape = cls(str(uuid.uuid4()) if run_id is None else run_id, port)
        started = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        tape._request("/api/runs", {
            "id": tape.id, "name": name, "format": "synctape/1",
            "startedAt": started.replace("+00:00", "Z"), "events": [],
        })
        return tape

    @classmethod
    def resume(cls, run_id: str, *, port: int = 4317) -> Tape:
        tape = cls(run_id, port)
        tape.snapshot()
        return tape

    def agent(self, name: str) -> Agent:
        return Agent(self, name)

    def snapshot(self) -> dict:
        return self._request(self._path)

    def last_checkpoint(self, agent: str | None = None) -> dict | None:
        events = self.snapshot()["events"]
        for index in reversed(range(len(events))):
            event = events[index]
            if event["kind"] == "checkpoint" and (
                agent is None or event["agent"] == agent
            ):
                return {**event, "step": index + 1}
        return None

    def fork(self, mode: str, step: int, *, name: str | None = None,
             value: Any = None) -> Tape:
        if mode not in {"guard", "skip", "replace", "resume"}:
            raise ValueError("Invalid branch mode")
        data: dict = {"mode": mode, "step": step}
        if name is not None:
            data["name"] = name
        if mode == "replace":
            data["value"] = value
        child = self._request(self._path + "/branches", data)
        return Tape(child["id"], self.port)


class Agent:
    def __init__(self, tape: Tape, name: str):
        self.tape = tape
        self.name = name

    def _record(self, kind: str, title: str, **fields: Any) -> dict:
        return self.tape._request(self.tape._path + "/record", {
            "kind": kind, "agent": self.name, "title": title, **fields,
        })

    def read(self, key: str, title: str | None = None) -> dict:
        return self._record("read", title or f"Read {key}", key=key)

    def write(self, key: str, value: Any, *, expected: int,
              guard: bool = True, title: str | None = None) -> dict:
        if type(expected) is not int or expected < 0 or type(guard) is not bool:
            raise ValueError("Expected a nonnegative version and boolean guard")
        return self._record("write", title or f"Write {key}", key=key,
                            value=value, expected=expected, guard=guard)

    def note(self, title: str, data: Any = None) -> dict:
        return self._record("note", title, data=data)

    def checkpoint(self, title: str, data: Any) -> dict:
        return self._record("checkpoint", title, data=data)

    def tool(self, title: str, inputs: Any, output: Any) -> dict:
        return self._record("tool", title, input=inputs, output=output)

    def capture(self, title: str, inputs: Any, execute: Callable[[], T],
                summarize: Callable[[T], Any]) -> T:
        """Record only the given inputs and output projection. Run the tool once."""
        recorded = json.loads(_encode(inputs))
        start = time.monotonic_ns()

        def elapsed() -> int:
            return (time.monotonic_ns() - start) // 1_000_000

        try:
            result = execute()
        except Exception:
            self.tool(title, recorded, {"ok": False, "durationMs": elapsed()})
            raise
        self.tool(title, recorded, {
            "ok": True, "durationMs": elapsed(), "result": summarize(result),
        })
        return result
