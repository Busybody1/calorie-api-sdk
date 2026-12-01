import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from calorie_api import CalorieApi, CalorieApiError  # noqa: E402


class StubHandler(BaseHTTPRequestHandler):
    hits = []

    def log_message(self, format, *args):
        return

    def send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        StubHandler.hits.append(self.path)
        if self.path == "/api/v1/foods/1":
            self.send_json(
                200,
                {"id": 1, "name": "Oats", "nutrients": [], "barcodes": [], "seen_key": self.headers.get("X-API-Key")},
            )
        elif self.path == "/api/v1/foods/2":
            self.send_json(401, {"detail": "Invalid API key"})
        elif self.path == "/api/v1/foods/3":
            self.send_response(307)
            self.send_header("Location", "/api/v1/foods/1")
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            self.send_json(404, {"detail": "Not Found"})

    def do_POST(self):
        StubHandler.hits.append(self.path)
        length = int(self.headers.get("Content-Length", "0"))
        received = json.loads(self.rfile.read(length))
        totals = {"calories": 100.0, "protein_g": 1.0, "carbohydrates_g": 1.0, "fat_g": 1.0, "fiber_g": 0.0, "sugars_g": 0.0}
        self.send_json(
            200,
            {
                "servings": received.get("servings", 1),
                "total": totals,
                "per_serving": totals,
                "ingredients_resolved": len(received["ingredients"]),
                "content_type": self.headers.get("Content-Type"),
            },
        )


class LocalServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), StubHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        StubHandler.hits.clear()
        patcher = mock.patch.dict(os.environ, {"no_proxy": "*", "NO_PROXY": "*"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = CalorieApi("local-key", base_url=self.base_url, timeout=5)

    def test_success_sends_key_header(self):
        food = self.client.get_food(1)
        self.assertEqual(food["name"], "Oats")
        self.assertEqual(food["seen_key"], "local-key")

    def test_http_error_over_the_wire(self):
        with self.assertRaises(CalorieApiError) as caught:
            self.client.get_food(2)
        self.assertEqual(caught.exception.status, 401)
        self.assertEqual(str(caught.exception), "Calorie API returned 401: Invalid API key")

    def test_redirect_is_not_followed(self):
        with self.assertRaises(CalorieApiError) as caught:
            self.client.get_food(3)
        self.assertEqual(caught.exception.status, 307)
        self.assertEqual(StubHandler.hits, ["/api/v1/foods/3"])

    def test_recipe_post_over_the_wire(self):
        result = self.client.calc_recipe([(1, 100), {"food_id": 2, "grams": 50.5}], servings=2)
        self.assertEqual(result["ingredients_resolved"], 2)
        self.assertEqual(result["servings"], 2)
        self.assertEqual(result["content_type"], "application/json")


if __name__ == "__main__":
    unittest.main()
