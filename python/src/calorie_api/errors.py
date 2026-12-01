from __future__ import annotations

from typing import Any, Literal, Optional

ErrorKind = Literal[
    "http_error",
    "timeout",
    "network_error",
    "invalid_response",
    "invalid_argument",
]


class CalorieApiError(Exception):
    def __init__(
        self,
        message: str,
        *,
        kind: ErrorKind = "http_error",
        status: Optional[int] = None,
        detail: Any = None,
        retry_after: Optional[int] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.kind = kind
        self.status = status
        self.detail = detail
        self.retry_after = retry_after
