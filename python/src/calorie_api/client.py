from __future__ import annotations

import json
import math
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union, cast

from ._version import __version__
from .errors import CalorieApiError
from .models import (
    ActivityLevel,
    BarcodeLookupResult,
    FoodDetails,
    FoodSearchPage,
    FoodSuggestion,
    Gender,
    Goal,
    Ingredient,
    MacroCalcResult,
    MatchMode,
    Mode,
    PortionCalcResult,
    RecipeCalcResult,
)

DEFAULT_BASE_URL = "https://calorieapiadmin.com"
DEFAULT_TIMEOUT = 30.0

_API_PREFIX = "/api/v1"
_DEMO_PREFIX = "/api/v1/public"
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_RAPIDAPI_HOST_PATTERN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+rapidapi\.com")
_API_SUFFIX_PATTERN = re.compile(r"/api/v1(?:/public)?$")
_VALIDATION_LOCATIONS = frozenset({"query", "body", "path", "header"})
_MISSING_KEY_MESSAGE = (
    "Missing API key. Pass api_key, set CALORIE_API_KEY, or pass demo=True to try the public demo. "
    "Get a free key at https://calorieapi.com/auth/register"
)

IngredientInput = Union[Ingredient, Mapping[str, Any], Tuple[int, float]]


class _RefuseRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> Optional[urllib.request.Request]:
        return None


def _invalid(message: str) -> CalorieApiError:
    return CalorieApiError(message, kind="invalid_argument")


def _clean(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    return stripped or None


def normalize_rapidapi_host(host: Optional[str]) -> str:
    value = (_clean(host) or "").lower()
    if not value:
        raise _invalid("rapidapi_host is required with rapidapi_key, for example your-api.p.rapidapi.com")
    if "://" in value:
        try:
            value = urllib.parse.urlsplit(value).hostname or ""
        except ValueError:
            value = ""
    else:
        value = value.split("/")[0].split(":")[0]
    if not _RAPIDAPI_HOST_PATTERN.fullmatch(value):
        raise _invalid("rapidapi_host must be a RapidAPI host such as your-api.p.rapidapi.com")
    return value


def _normalize_base_url(raw: Any) -> str:
    if not isinstance(raw, str):
        raise _invalid("base_url must be a string")
    try:
        parts = urllib.parse.urlsplit(raw.strip())
        hostname = parts.hostname
        _ = parts.port
    except ValueError:
        raise _invalid(f"base_url is not a valid URL: {raw}") from None
    if not parts.scheme or not hostname:
        raise _invalid(f"base_url is not a valid URL: {raw}")
    is_local = hostname in _LOCAL_HOSTS
    if not (parts.scheme == "https" or (parts.scheme == "http" and is_local)):
        raise _invalid("base_url must use https (http is allowed only for localhost)")
    if parts.query or parts.fragment or parts.username or parts.password:
        raise _invalid("base_url must not contain a query string, fragment or credentials")
    path = parts.path.rstrip("/")
    if _API_SUFFIX_PATTERN.search(path):
        raise _invalid("base_url is the API origin, for example https://calorieapiadmin.com, without /api/v1")
    return f"{parts.scheme}://{parts.netloc}{path}"


def _require_str(value: Any, name: str) -> str:
    if not isinstance(value, str):
        raise _invalid(f"{name} must be a string")
    return value.strip()


def _require_positive_int(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise _invalid(f"{name} must be a positive integer")
    return value


def _require_number(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise _invalid(f"{name} must be a finite number")
    return value


def _ingredient(item: Any, index: int) -> Dict[str, Any]:
    if isinstance(item, Mapping):
        food_id, grams = item.get("food_id"), item.get("grams")
    elif isinstance(item, (tuple, list)) and len(item) == 2:
        food_id, grams = item
    else:
        raise _invalid(
            f"ingredients[{index}] must be a mapping with food_id and grams, or a (food_id, grams) pair"
        )
    return {
        "food_id": _require_positive_int(food_id, f"ingredients[{index}].food_id"),
        "grams": _require_number(grams, f"ingredients[{index}].grams"),
    }


def _query_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _extract_detail(payload: Any) -> Any:
    if isinstance(payload, str):
        return payload
    if not isinstance(payload, dict):
        return None
    for key in ("detail", "message", "error"):
        if payload.get(key) is not None:
            return payload[key]
    return None


def _format_validation_item(item: Any) -> Optional[str]:
    if isinstance(item, str):
        return item
    if not isinstance(item, dict):
        return None
    message = item.get("msg") if isinstance(item.get("msg"), str) else item.get("message")
    if not isinstance(message, str):
        return json.dumps(item)
    location = item.get("loc")
    if isinstance(location, list):
        parts = [str(part) for part in location]
        if parts and parts[0] in _VALIDATION_LOCATIONS:
            parts = parts[1:]
        if parts:
            return f"{'.'.join(parts)}: {message}"
    return message


def _format_detail(detail: Any) -> Optional[str]:
    if isinstance(detail, str):
        return detail.strip() or None
    if isinstance(detail, list):
        parts = [text for text in (_format_validation_item(item) for item in detail) if text]
        return "; ".join(parts) or None
    if isinstance(detail, dict):
        for key in ("message", "msg"):
            if isinstance(detail.get(key), str):
                return cast(str, detail[key])
        return json.dumps(detail)
    return None


def _retry_after(value: Optional[str]) -> Optional[int]:
    if not value or not value.strip():
        return None
    text = value.strip()
    try:
        seconds = float(text)
    except ValueError:
        seconds = None
    if seconds is not None:
        if math.isfinite(seconds) and seconds >= 0:
            return math.ceil(seconds)
        return None
    try:
        when = parsedate_to_datetime(text)
    except (TypeError, ValueError, IndexError):
        return None
    if when is None:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return max(0, math.ceil((when - datetime.now(timezone.utc)).total_seconds()))


def _decode_json(raw: bytes) -> Tuple[bool, Any]:
    if not raw:
        return False, None
    try:
        return True, json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return False, None


def _http_error(error: urllib.error.HTTPError) -> CalorieApiError:
    status = error.code
    try:
        raw = error.read()
    except Exception:
        raw = b""
    parsed, payload = _decode_json(raw if isinstance(raw, bytes) else b"")
    detail = _extract_detail(payload) if parsed else None
    headers = error.headers
    retry_after = _retry_after(headers.get("Retry-After") if headers is not None else None)
    if 300 <= status < 400:
        reason = "redirects are not followed, check base_url"
    else:
        reason = _format_detail(detail) or (str(error.reason).strip() if error.reason else "") or "request failed"
    return CalorieApiError(
        f"Calorie API returned {status}: {reason}",
        status=status,
        detail=detail,
        retry_after=retry_after,
    )


class CalorieApi:
    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        rapidapi_key: Optional[str] = None,
        rapidapi_host: Optional[str] = None,
        demo: bool = False,
        base_url: Optional[str] = None,
        timeout: float = DEFAULT_TIMEOUT,
    ) -> None:
        rapid_key = _clean(rapidapi_key)
        direct_key = _clean(api_key)
        if direct_key is None and rapid_key is None:
            direct_key = _clean(os.environ.get("CALORIE_API_KEY"))

        headers = {
            "Accept": "application/json",
            "User-Agent": f"calorie-api-python/{__version__}",
        }
        default_base_url = DEFAULT_BASE_URL
        mode: Mode
        if rapid_key:
            host = normalize_rapidapi_host(rapidapi_host)
            mode = "rapidapi"
            prefix = _API_PREFIX
            default_base_url = f"https://{host}"
            headers["X-RapidAPI-Key"] = rapid_key
            headers["X-RapidAPI-Host"] = host
        elif direct_key:
            mode = "direct"
            prefix = _API_PREFIX
            headers["X-API-Key"] = direct_key
        elif demo:
            mode = "demo"
            prefix = _DEMO_PREFIX
        else:
            raise _invalid(_MISSING_KEY_MESSAGE)

        if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not math.isfinite(timeout) or timeout <= 0:
            raise _invalid("timeout must be a positive number of seconds")

        self.mode: Mode = mode
        self.base_url = default_base_url if base_url is None else _normalize_base_url(base_url)
        self.timeout = float(timeout)
        self._prefix = prefix
        self._headers = headers
        self._opener = urllib.request.build_opener(_RefuseRedirects)

    def __repr__(self) -> str:
        return f"CalorieApi(mode={self.mode!r}, base_url={self.base_url!r})"

    def search_foods(
        self,
        query: str,
        *,
        limit: Optional[int] = None,
        skip: Optional[int] = None,
        match_mode: Optional[MatchMode] = None,
        verified_only: Optional[bool] = None,
        brand: Optional[str] = None,
        brand_id: Optional[int] = None,
        category: Optional[str] = None,
        category_id: Optional[int] = None,
        nutrient_id: Optional[int] = None,
        min_amount: Optional[float] = None,
        max_amount: Optional[float] = None,
        min_calories: Optional[float] = None,
        max_calories: Optional[float] = None,
        min_protein: Optional[float] = None,
        max_protein: Optional[float] = None,
        min_carbs: Optional[float] = None,
        max_carbs: Optional[float] = None,
        min_fat: Optional[float] = None,
        max_fat: Optional[float] = None,
    ) -> FoodSearchPage:
        params: Dict[str, Any] = {
            "q": _require_str(query, "query"),
            "limit": limit,
            "skip": skip,
            "match_mode": match_mode,
            "verified_only": verified_only,
            "brand": brand,
            "brand_id": brand_id,
            "category": category,
            "category_id": category_id,
            "nutrient_id": nutrient_id,
            "min_amount": min_amount,
            "max_amount": max_amount,
            "min_calories": min_calories,
            "max_calories": max_calories,
            "min_protein": min_protein,
            "max_protein": max_protein,
            "min_carbs": min_carbs,
            "max_carbs": max_carbs,
            "min_fat": min_fat,
            "max_fat": max_fat,
        }
        return cast(FoodSearchPage, self._request("GET", "/search/foods", query=params))

    def suggest_foods(self, query: str, *, limit: Optional[int] = None) -> List[FoodSuggestion]:
        text = _require_str(query, "query")
        if not text:
            raise _invalid("query must not be empty")
        return cast(
            List[FoodSuggestion],
            self._request("GET", "/search/suggest", query={"q": text, "limit": limit}),
        )

    def lookup_barcode(self, barcode: str) -> BarcodeLookupResult:
        digits = re.sub(r"\D", "", _require_str(barcode, "barcode"))
        if not digits:
            raise _invalid("barcode must contain digits")
        return cast(BarcodeLookupResult, self._request("GET", f"/search/barcode/{digits}"))

    def get_food(self, food_id: int) -> FoodDetails:
        _require_positive_int(food_id, "food_id")
        return cast(FoodDetails, self._request("GET", f"/foods/{food_id}"))

    def calc_macros(
        self,
        *,
        age: int,
        gender: Gender,
        weight_kg: float,
        height_cm: float,
        activity: ActivityLevel,
        goal: Goal,
    ) -> MacroCalcResult:
        params = {
            "age": age,
            "gender": gender,
            "weight_kg": weight_kg,
            "height_cm": height_cm,
            "activity": activity,
            "goal": goal,
        }
        for name, value in params.items():
            if value is None:
                raise _invalid(f"{name} is required")
        return cast(MacroCalcResult, self._request("GET", "/calc/macros", query=params))

    def calc_portion(self, food_id: int, grams: float) -> PortionCalcResult:
        params = {
            "food_id": _require_positive_int(food_id, "food_id"),
            "grams": _require_number(grams, "grams"),
        }
        return cast(PortionCalcResult, self._request("GET", "/calc/portion", query=params))

    def calc_recipe(
        self,
        ingredients: Sequence[IngredientInput],
        *,
        servings: Optional[int] = None,
    ) -> RecipeCalcResult:
        if isinstance(ingredients, (str, bytes)) or not isinstance(ingredients, Sequence) or not ingredients:
            raise _invalid("ingredients must be a non-empty list")
        body: Dict[str, Any] = {
            "ingredients": [_ingredient(item, index) for index, item in enumerate(ingredients)],
        }
        if servings is not None:
            body["servings"] = _require_positive_int(servings, "servings")
        return cast(RecipeCalcResult, self._request("POST", "/calc/recipe", body=body))

    def _build_url(self, path: str, query: Optional[Mapping[str, Any]]) -> str:
        url = f"{self.base_url}{self._prefix}{path}"
        pairs = [(name, _query_value(value)) for name, value in (query or {}).items() if value is not None]
        if pairs:
            url = f"{url}?{urllib.parse.urlencode(pairs)}"
        return url

    def _request(
        self,
        method: str,
        path: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        body: Any = None,
    ) -> Any:
        headers = dict(self._headers)
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(
            self._build_url(path, query),
            data=data,
            headers=headers,
            method=method,
        )
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                status = int(getattr(response, "status", None) or response.getcode())
                raw = response.read()
        except urllib.error.HTTPError as error:
            raise _http_error(error) from None
        except urllib.error.URLError as error:
            if isinstance(error.reason, (socket.timeout, TimeoutError)):
                raise self._timeout_error() from error
            raise CalorieApiError(
                f"Could not reach Calorie API: {error.reason}", kind="network_error"
            ) from error
        except (socket.timeout, TimeoutError) as error:
            raise self._timeout_error() from error
        except OSError as error:
            raise CalorieApiError(f"Could not reach Calorie API: {error}", kind="network_error") from error

        parsed, payload = _decode_json(raw)
        if not parsed:
            raise CalorieApiError(
                f"Calorie API returned {status} with a body that is not JSON",
                kind="invalid_response",
                status=status,
            )
        return payload

    def _timeout_error(self) -> CalorieApiError:
        return CalorieApiError(
            f"Calorie API did not respond within {self.timeout:g} seconds",
            kind="timeout",
        )
