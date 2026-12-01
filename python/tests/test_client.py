import io
import json
import os
import socket
import sys
import unittest
import urllib.error
import urllib.parse
from email.message import Message
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from calorie_api import (  # noqa: E402
    DEFAULT_BASE_URL,
    CalorieApi,
    CalorieApiError,
    __version__,
    normalize_rapidapi_host,
)
from calorie_api.client import _RefuseRedirects  # noqa: E402


class FakeResponse:
    def __init__(self, body, status=200):
        self.status = status
        self._body = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")

    def read(self):
        return self._body

    def getcode(self):
        return self.status

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        return False


class FakeOpener:
    def __init__(self, *outcomes):
        self.outcomes = list(outcomes)
        self.calls = []

    def open(self, request, timeout=None):
        self.calls.append((request, timeout))
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome

    @property
    def request(self):
        return self.calls[-1][0]


def http_error(status, body=None, reason="Error", headers=None):
    message = Message()
    for name, value in (headers or {}).items():
        message[name] = value
    raw = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8") if body is not None else b""
    return urllib.error.HTTPError(
        "https://calorieapiadmin.com/x", status, reason, message, io.BytesIO(raw)
    )


def split_url(request):
    parts = urllib.parse.urlsplit(request.full_url)
    return f"{parts.scheme}://{parts.netloc}{parts.path}", dict(urllib.parse.parse_qsl(parts.query))


def make_client(*outcomes, **options):
    options.setdefault("api_key", "test-key")
    client = CalorieApi(**options)
    opener = FakeOpener(*outcomes)
    client._opener = opener
    return client, opener


class IsolatedEnvTestCase(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict(os.environ)
        patcher.start()
        self.addCleanup(patcher.stop)
        os.environ.pop("CALORIE_API_KEY", None)


class ConfigurationTests(IsolatedEnvTestCase):
    def test_missing_key_raises_clear_error(self):
        with self.assertRaises(CalorieApiError) as caught:
            CalorieApi()
        self.assertEqual(caught.exception.kind, "invalid_argument")
        self.assertIn("CALORIE_API_KEY", str(caught.exception))

    def test_reads_key_from_environment(self):
        os.environ["CALORIE_API_KEY"] = "env-key"
        client = CalorieApi()
        opener = FakeOpener(FakeResponse({"data": [], "total": 0, "skip": 0, "limit": 5}))
        client._opener = opener
        client.search_foods("apple")
        self.assertEqual(client.mode, "direct")
        self.assertEqual(opener.request.get_header("X-api-key"), "env-key")

    def test_direct_defaults(self):
        client = CalorieApi("secret-value")
        self.assertEqual(client.mode, "direct")
        self.assertEqual(client.base_url, DEFAULT_BASE_URL)
        self.assertEqual(client.base_url, "https://calorieapiadmin.com")
        self.assertEqual(client.timeout, 30.0)
        self.assertNotIn("secret-value", repr(client))

    def test_demo_mode_uses_public_prefix_without_key(self):
        client, opener = make_client(
            FakeResponse({"data": [], "total": 0, "skip": 0, "limit": 5}), api_key=None, demo=True
        )
        client.search_foods("apple", limit=5)
        base, _ = split_url(opener.request)
        self.assertEqual(client.mode, "demo")
        self.assertEqual(base, "https://calorieapiadmin.com/api/v1/public/search/foods")
        self.assertIsNone(opener.request.get_header("X-api-key"))

    def test_api_key_wins_over_demo(self):
        self.assertEqual(CalorieApi("k", demo=True).mode, "direct")

    def test_rapidapi_mode(self):
        client, opener = make_client(
            FakeResponse([]),
            api_key="ignored",
            rapidapi_key="rapid-key",
            rapidapi_host="calorie-api.p.rapidapi.com",
        )
        client.suggest_foods("chi")
        base, _ = split_url(opener.request)
        self.assertEqual(client.mode, "rapidapi")
        self.assertEqual(base, "https://calorie-api.p.rapidapi.com/api/v1/search/suggest")
        self.assertEqual(opener.request.get_header("X-rapidapi-key"), "rapid-key")
        self.assertEqual(opener.request.get_header("X-rapidapi-host"), "calorie-api.p.rapidapi.com")
        self.assertIsNone(opener.request.get_header("X-api-key"))

    def test_rapidapi_host_validation(self):
        self.assertEqual(normalize_rapidapi_host("Calorie-API.p.rapidapi.com"), "calorie-api.p.rapidapi.com")
        self.assertEqual(
            normalize_rapidapi_host("https://calorie-api.p.rapidapi.com/v1"), "calorie-api.p.rapidapi.com"
        )
        for bad in [
            "",
            "evil.example",
            "calorieapiadmin.com",
            "evil.com#.rapidapi.com",
            "https://x.rapidapi.com@evil.com",
            ".rapidapi.com",
            "x.rapidapi.com\nevil",
        ]:
            with self.assertRaises(CalorieApiError, msg=bad):
                normalize_rapidapi_host(bad)
        with self.assertRaises(CalorieApiError):
            CalorieApi(rapidapi_key="k")

    def test_base_url_override_and_validation(self):
        self.assertEqual(CalorieApi("k", base_url="https://staging.example.com/").base_url, "https://staging.example.com")
        self.assertEqual(CalorieApi("k", base_url="http://localhost:8000").base_url, "http://localhost:8000")
        for bad in [
            "http://example.com",
            "https://calorieapiadmin.com/api/v1",
            "https://example.com?x=1",
            "not a url",
            "https://example.com:notaport",
        ]:
            with self.assertRaises(CalorieApiError, msg=bad):
                CalorieApi("k", base_url=bad)

    def test_timeout_validation(self):
        with self.assertRaises(CalorieApiError):
            CalorieApi("k", timeout=0)
        self.assertEqual(CalorieApi("k", timeout=5).timeout, 5.0)


class EndpointTests(IsolatedEnvTestCase):
    def test_search_foods_sends_filters(self):
        page = {"data": [{"id": 1, "name": "Apple"}], "total": 1, "skip": 0, "limit": 5}
        client, opener = make_client(FakeResponse(page))
        result = client.search_foods(
            "  apple  ",
            limit=5,
            skip=10,
            match_mode="all",
            verified_only=True,
            brand="Tesco",
            category_id=3,
            min_protein=10,
            max_calories=250.5,
        )
        self.assertEqual(result, page)
        request, timeout = opener.calls[0]
        base, query = split_url(request)
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(timeout, 30.0)
        self.assertEqual(base, "https://calorieapiadmin.com/api/v1/search/foods")
        self.assertEqual(
            query,
            {
                "q": "apple",
                "limit": "5",
                "skip": "10",
                "match_mode": "all",
                "verified_only": "true",
                "brand": "Tesco",
                "category_id": "3",
                "min_protein": "10",
                "max_calories": "250.5",
            },
        )
        self.assertEqual(request.get_header("X-api-key"), "test-key")
        self.assertEqual(request.get_header("Accept"), "application/json")
        self.assertEqual(request.get_header("User-agent"), f"calorie-api-python/{__version__}")
        self.assertIsNone(request.data)

    def test_search_foods_omits_unset_params_and_checks_type(self):
        client, opener = make_client(FakeResponse({"data": [], "total": 0, "skip": 0, "limit": 30}))
        client.search_foods("rice")
        self.assertEqual(split_url(opener.request)[1], {"q": "rice"})
        with self.assertRaises(CalorieApiError):
            client.search_foods(42)

    def test_suggest_foods(self):
        suggestions = [{"id": 7, "name": "Chicken breast", "brand_name": None}]
        client, opener = make_client(FakeResponse(suggestions))
        self.assertEqual(client.suggest_foods("chi", limit=8), suggestions)
        base, query = split_url(opener.request)
        self.assertEqual(base, "https://calorieapiadmin.com/api/v1/search/suggest")
        self.assertEqual(query, {"q": "chi", "limit": "8"})
        with self.assertRaises(CalorieApiError):
            client.suggest_foods("   ")

    def test_lookup_barcode_keeps_digits_only(self):
        client, opener = make_client(FakeResponse({"barcode": "3017620422003", "product": {"name": "Nutella"}}))
        result = client.lookup_barcode(" 3017620-422003 ")
        self.assertEqual(result["product"]["name"], "Nutella")
        self.assertEqual(split_url(opener.request)[0], "https://calorieapiadmin.com/api/v1/search/barcode/3017620422003")
        for bad in ["../admin", 3017620422003]:
            with self.assertRaises(CalorieApiError):
                client.lookup_barcode(bad)

    def test_get_food(self):
        client, opener = make_client(FakeResponse({"id": 12345, "name": "Oats", "nutrients": [], "barcodes": []}))
        self.assertEqual(client.get_food(12345)["name"], "Oats")
        self.assertEqual(split_url(opener.request)[0], "https://calorieapiadmin.com/api/v1/foods/12345")
        for bad in [0, -1, 1.5, "12", True]:
            with self.assertRaises(CalorieApiError, msg=repr(bad)):
                client.get_food(bad)

    def test_calc_macros(self):
        client, opener = make_client(FakeResponse({"bmr": 1780, "tdee": 2759}))
        result = client.calc_macros(
            age=28, gender="male", weight_kg=80, height_cm=178, activity="moderately_active", goal="maintain"
        )
        self.assertEqual(result["tdee"], 2759)
        base, query = split_url(opener.request)
        self.assertEqual(base, "https://calorieapiadmin.com/api/v1/calc/macros")
        self.assertEqual(
            query,
            {
                "age": "28",
                "gender": "male",
                "weight_kg": "80",
                "height_cm": "178",
                "activity": "moderately_active",
                "goal": "maintain",
            },
        )
        with self.assertRaises(CalorieApiError):
            client.calc_macros(
                age=28, gender="male", weight_kg=None, height_cm=178, activity="sedentary", goal="lose"
            )

    def test_calc_portion(self):
        client, opener = make_client(FakeResponse({"food_id": 5, "food_name": "Rice", "requested_grams": 150}))
        client.calc_portion(5, 150)
        base, query = split_url(opener.request)
        self.assertEqual(base, "https://calorieapiadmin.com/api/v1/calc/portion")
        self.assertEqual(query, {"food_id": "5", "grams": "150"})
        with self.assertRaises(CalorieApiError):
            client.calc_portion(5, float("nan"))

    def test_calc_recipe_posts_json(self):
        totals = {"calories": 1}
        response = {"servings": 4, "total": totals, "per_serving": totals, "ingredients_resolved": 2}
        client, opener = make_client(FakeResponse(response), FakeResponse(response))
        result = client.calc_recipe(
            [{"food_id": 12345, "grams": 300}, (67890, 200)],
            servings=4,
        )
        self.assertEqual(result["ingredients_resolved"], 2)
        request = opener.calls[0][0]
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(split_url(request)[0], "https://calorieapiadmin.com/api/v1/calc/recipe")
        self.assertEqual(request.get_header("Content-type"), "application/json")
        self.assertEqual(
            json.loads(request.data),
            {
                "ingredients": [{"food_id": 12345, "grams": 300}, {"food_id": 67890, "grams": 200}],
                "servings": 4,
            },
        )
        client.calc_recipe([{"food_id": 1, "grams": 50}])
        self.assertEqual(json.loads(opener.calls[1][0].data), {"ingredients": [{"food_id": 1, "grams": 50}]})
        for bad_ingredients in ([], "rice", [{"foodId": 1, "grams": 50}], [(1,)]):
            with self.assertRaises(CalorieApiError, msg=repr(bad_ingredients)):
                client.calc_recipe(bad_ingredients)
        with self.assertRaises(CalorieApiError):
            client.calc_recipe([(1, 50)], servings=0)


class ErrorTests(IsolatedEnvTestCase):
    def assert_error(self, client_call, **expected):
        with self.assertRaises(CalorieApiError) as caught:
            client_call()
        for name, value in expected.items():
            self.assertEqual(getattr(caught.exception, name), value, name)
        return caught.exception

    def test_http_error_includes_status_and_detail(self):
        client, _ = make_client(http_error(401, {"detail": "Invalid API key"}, "Unauthorized"))
        error = self.assert_error(
            lambda: client.search_foods("apple"),
            kind="http_error",
            status=401,
            detail="Invalid API key",
            retry_after=None,
        )
        self.assertEqual(str(error), "Calorie API returned 401: Invalid API key")

    def test_not_found(self):
        client, _ = make_client(http_error(404, {"detail": "Food not found for barcode"}, "Not Found"))
        error = self.assert_error(lambda: client.lookup_barcode("0000000000000"), status=404)
        self.assertEqual(str(error), "Calorie API returned 404: Food not found for barcode")

    def test_validation_error_is_flattened(self):
        detail = [
            {"type": "greater_than", "loc": ["query", "weight_kg"], "msg": "Input should be greater than 0"},
            {"type": "enum", "loc": ["query", "goal"], "msg": "Input should be 'lose', 'maintain' or 'gain'"},
        ]
        client, _ = make_client(http_error(422, {"detail": detail}, "Unprocessable Entity"))
        error = self.assert_error(
            lambda: client.calc_macros(
                age=30, gender="male", weight_kg=0, height_cm=170, activity="sedentary", goal="bulk"
            ),
            status=422,
            detail=detail,
        )
        self.assertEqual(
            str(error),
            "Calorie API returned 422: weight_kg: Input should be greater than 0; "
            "goal: Input should be 'lose', 'maintain' or 'gain'",
        )

    def test_retry_after_is_parsed(self):
        client, _ = make_client(
            http_error(429, {"detail": "Rate limit exceeded"}, "Too Many Requests", {"Retry-After": "42"})
        )
        error = self.assert_error(lambda: client.get_food(1), status=429, retry_after=42)
        self.assertIn("Rate limit exceeded", str(error))

    def test_non_json_error_uses_reason(self):
        client, _ = make_client(http_error(502, b"<html>Bad gateway</html>", "Bad Gateway"))
        error = self.assert_error(lambda: client.get_food(1), status=502, detail=None)
        self.assertEqual(str(error), "Calorie API returned 502: Bad Gateway")

    def test_redirect_is_refused(self):
        handler = _RefuseRedirects()
        self.assertIsNone(handler.redirect_request(None, None, 307, "Temporary Redirect", Message(), "https://x/"))
        client, _ = make_client(http_error(307, b"", "Temporary Redirect", {"Location": "https://elsewhere.example/"}))
        error = self.assert_error(lambda: client.get_food(1), status=307)
        self.assertIn("redirects are not followed", str(error))

    def test_success_with_non_json_body(self):
        client, _ = make_client(FakeResponse(b"ok"))
        self.assert_error(lambda: client.get_food(1), kind="invalid_response", status=200)

    def test_network_error(self):
        client, _ = make_client(urllib.error.URLError(ConnectionRefusedError("refused")))
        error = self.assert_error(lambda: client.get_food(1), kind="network_error", status=None)
        self.assertIn("refused", str(error))

    def test_timeouts(self):
        client, _ = make_client(
            urllib.error.URLError(socket.timeout("timed out")),
            socket.timeout("timed out"),
            timeout=2.5,
        )
        error = self.assert_error(lambda: client.get_food(1), kind="timeout")
        self.assertIn("2.5 seconds", str(error))
        self.assert_error(lambda: client.get_food(1), kind="timeout")


if __name__ == "__main__":
    unittest.main()
