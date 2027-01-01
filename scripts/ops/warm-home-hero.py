"""Fill the local Next image cache from the already checked home page. Never fetch the origin here."""

import http.client
import re
import sys
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlsplit

# A phone and 76vw on a 1440px desktop, then a wider or a denser desktop.
WIDTHS = (1200, 1920)


class HeroHint(HTMLParser):
    srcset = ""

    def handle_starttag(self, tag, attrs):
        if tag != "link" or self.srcset:
            return
        link = dict(attrs)
        if link.get("rel") == "preload" and link.get("as") == "image" and link.get("fetchpriority") == "high":
            self.srcset = link.get("imagesrcset") or ""


def candidates(html):
    parser = HeroHint()
    parser.feed(html.partition("</head>")[0])
    found = {}
    for entry in parser.srcset.split(","):
        fields = entry.split()
        if len(fields) != 2 or not fields[0].startswith("/_next/image?"):
            continue
        path, descriptor = fields
        query = parse_qs(path.partition("?")[2], keep_blank_values=True, max_num_fields=4)
        if set(query) != {"url", "w", "q"} or len(query["url"]) != 1 or query["q"] != ["75"]:
            continue
        photo = urlsplit(query["url"][0])
        if photo.scheme != "https" or photo.netloc not in {"cdn.maky.store", "cms-media.maky.store"}:
            continue
        for width in WIDTHS:
            if descriptor == f"{width}w" and query["w"] == [str(width)]:
                found[width] = path
    return [(width, found[width]) for width in WIDTHS if width in found]


def prime(base, html):
    # No proxies, redirects, cookies or arbitrary destinations. Use the same Accept
    # negotiation as the browser and let Next handle validation, TTL and disk space.
    local = re.fullmatch(r"http://(127\.0\.0\.1|localhost):([0-9]{1,5})", base)
    if not local:
        return
    for width, path in candidates(html):
        conn = http.client.HTTPConnection(local[1], int(local[2]), timeout=3)
        try:
            conn.request("GET", path, headers={"Accept": "image/avif,image/webp,image/*,*/*;q=0.8"})
            response = conn.getresponse()
            if response.status != 200 or response.getheader("Content-Type") != "image/avif":
                print(f"[hero] {width}w skipped (HTTP {response.status})")
                continue
            while response.read(65536):
                pass
            state = response.getheader("x-nextjs-cache")
            print(f"[hero] {width}w {state if state in ('MISS', 'HIT', 'STALE') else 'served'}")
        except (OSError, http.client.HTTPException):
            print(f"[hero] {width}w unavailable")
            break
        finally:
            conn.close()


if __name__ == "__main__":
    with open(sys.argv[2], encoding="utf-8") as page:
        prime(sys.argv[1], page.read(131072))
