"""Opt-in Chromium regression test. Run against a local Vite build with Python Playwright and Pillow."""
import io
import re
import shutil
import sys

from PIL import Image
from playwright.sync_api import expect, sync_playwright


def verify(browser, url, software):
    page = browser.new_page(viewport={"width": 1024, "height": 768}, reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    if software:
        page.add_init_script("""
            const get = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
              return kind.startsWith("webgl") ? null : get.call(this, kind, ...args);
            };
        """)
    page.goto(url)
    canvas = page.locator(".scene canvas")
    expect(canvas).to_have_count(1)
    expect(canvas).to_have_attribute("data-renderer", "software" if software else "gpu")
    expect(canvas).to_have_attribute("data-ready", "true")
    expect(page.get_by_text("Paused", exact=True)).to_be_visible()
    # A successful draw call, nonzero point count and annotations once hid a
    # blank shader. Inspect actual canvas pixels, excluding all HTML/SVG guides.
    page.add_style_tag(content=".scene svg, .scene-label, .scene-wrap > :not(.scene) { visibility: hidden }")
    first = Image.open(io.BytesIO(canvas.screenshot())).convert("RGB")
    colors = first.getcolors(maxcolors=first.width * first.height)
    blue = sum(n for n, (r, g, b) in colors if b > 60 and b > 1.35*r and b > 1.08*g)
    mint = sum(n for n, (r, g, b) in colors if g > 110 and g > 1.8*r and g > 1.15*b)
    assert blue > 40_000 and mint > 500, (blue, mint, errors)
    page.get_by_role("switch", name="Person only").click()
    expect(page.locator(".metrics strong").first).to_have_text(re.compile(r"^[1-9][., ]?[0-9]{3}$"))
    isolated = Image.open(io.BytesIO(canvas.screenshot())).convert("RGB")
    assert isolated.tobytes() != first.tobytes()
    assert not errors, errors
    print(f"{'Canvas' if software else 'WebGL'} rendered room and person, then isolated person.")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chromium = playwright.chromium.launch(executable_path=shutil.which("chromium"), args=["--enable-unsafe-swiftshader"])
        for fallback in (False, True):
            verify(chromium, sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4173/", fallback)
        chromium.close()
