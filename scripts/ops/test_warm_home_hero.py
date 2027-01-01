"""Run with python3 scripts/ops/test_warm_home_hero.py. No server or network needed."""
import runpy
import unittest
from html import escape
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode

helper = runpy.run_path(str(Path(__file__).with_name("warm-home-hero.py")))


def image(width, url="https://cdn.maky.store/products/hero.png"):
    return "/_next/image?" + urlencode({"url": url, "w": width, "q": 75})


def hint(*items):
    return '<link as="image" rel="preload" fetchPriority="high" imageSrcSet="' + escape(", ".join(items)) + '"/>'


class HeroTests(unittest.TestCase):
    def test_mobile_then_desktop_from_the_published_set(self):
        for url in ["https://cdn.maky.store/photo.png", "https://cms-media.maky.store/media/hero.avif?v=2"]:
            small, large = image(1200, url), image(1920, url)
            html = '<link as="image" rel="preload" href="/logo.webp">' + hint(
                large + " 1920w", image(640) + " 640w", small + " 1200w", small + " 1200w")
            self.assertEqual(helper["candidates"](html), [(1200, small), (1920, large)])

    def test_no_guessing_or_unrelated_requests(self):
        valid = hint(image(1200) + " 1200w")
        for html in ["", "</head>" + valid, valid.replace("high", "low"), hint(image(1200) + " 1920w"),
                     hint("/other 1200w"), hint("https://cdn.maky.store" + image(1200) + " 1200w"),
                     hint(image(1200, "http://localhost/photo") + " 1200w"),
                     hint(image(1200, "https://cdn.maky.store.example.org/photo") + " 1200w"),
                     hint(image(1200) + "&w=1920 1200w"), hint(image(1200).replace("q=75", "q=60") + " 1200w")]:
            self.assertEqual(helper["candidates"](html), [], html)

    @patch("http.client.HTTPConnection")
    def test_loopback_only_and_no_redirects(self, connect):
        html = hint(image(1200) + " 1200w")
        for host in ["https://maky.store", "http://localhost:3000/path", "http://127.0.0.1:3000@other"]:
            helper["prime"](host, html)
        connect.assert_not_called()
        conn = connect.return_value
        conn.getresponse.return_value.status = 302
        helper["prime"]("http://127.0.0.1:3000", html)
        connect.assert_called_once_with("127.0.0.1", 3000, timeout=3)
        conn.request.assert_called_once()
        self.assertEqual(conn.request.call_args.args, ("GET", image(1200)))
        self.assertIn("image/avif", conn.request.call_args.kwargs["headers"]["Accept"])
        conn.close.assert_called_once()

    @patch("http.client.HTTPConnection")
    def test_timeout_stops_the_batch(self, connect):
        conn = connect.return_value
        conn.getresponse.side_effect = TimeoutError()
        helper["prime"]("http://localhost:3000", hint(image(1200) + " 1200w", image(1920) + " 1920w"))
        conn.request.assert_called_once()
        conn.close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
