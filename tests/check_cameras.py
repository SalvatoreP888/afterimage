"""Run with Python Playwright + Pillow against a local Vite build. No hardware or models required."""
import io
import shutil
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright


# Canvas media tracks exercise real video playback and capture. Stub just the
# depth model so the OpenCV alignment worker and 3D renderers run unchanged.
CAMERAS = r"""
const media = new EventTarget();
const devices = ['red', 'blue'].map(deviceId => ({deviceId, label:deviceId, kind:'videoinput'}));
const rig = window.rig = { tracks:[], room:false, models:[] };
media.enumerateDevices = async () => devices;
media.getUserMedia = async ({video}) => {
  const id = video.deviceId?.exact || 'red';
  if (rig.tracks.some(t => t.readyState === 'live' && t.getSettings().deviceId === id))
    throw new DOMException('Device in use', 'NotReadableError');
  const canvas = document.createElement('canvas');
  canvas.width = 576; canvas.height = 432;
  const ctx = canvas.getContext('2d', {alpha:false});
  let seed = 7;
  const texture = ctx.createImageData(672,432);
  for (let i=0; i<texture.data.length; i+=4) {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    const v = seed >>> 24;
    texture.data.set([v,v,v,255], i);
  }
  function draw() {
    if (!rig.room) { ctx.fillStyle = id; ctx.fillRect(0,0,576,432); return; }
    [11,15,20,25].forEach((d,i) => ctx.putImageData(texture,id === 'red' ? 0 : -3*d,0,0,i*108,672,108));
  }
  draw();
  const stream = canvas.captureStream(10);
  const track = stream.getVideoTracks()[0];
  track.getSettings = () => ({deviceId:id});
  rig.tracks.push(track);
  const timer = setInterval(() => track.readyState === 'ended' ? clearInterval(timer) : draw(), 95);
  return stream;
};
Object.defineProperty(navigator,'mediaDevices',{value:media});
const NativeWorker = window.Worker;
window.Worker = class {
  constructor(url, options) {
    if (options?.name !== 'afterimage-depth') return new NativeWorker(url,options);
  }
  postMessage({type,device,id,width,height}) {
    let data;
    if (type === 'init') {
      rig.models.push(device);
      data = rig.models.length === 2 ? {type:'error', message:'Second GPU unavailable'}
        : {type:'ready',backend:device};
    } else {
      const f = width / (2*Math.tan(65*Math.PI/360));
      const depth = Float32Array.from({length:width*height}, (_,i) =>
        ([11,15,20,25][Math.floor(i/width/36)]/(0.22*f) - 0.2)/1.8);
      data = {type:'frame',id,depth,backend:'fixture'};
    }
    setTimeout(() => { if (!this.stopped) this.onmessage({data}); },5);
  }
  terminate() { this.stopped = true; }
};
"""


def check(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("https://**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.add_init_script(CAMERAS)
    page.add_init_script("Object.defineProperty(navigator,'clipboard',{value:{writeText:async text => {window.report=text}}})")
    page.goto(url)

    def click(label):
        page.get_by_role("button", name=label, exact=True).click()

    def check_color(canvas, channel):
        expect(canvas).to_have_attribute("data-ready", "true")
        image = Image.open(io.BytesIO(canvas.screenshot())).convert("RGB")
        area = image.width * image.height
        pixels = sum(n for n, color in image.getcolors(area) if color[channel] > 190 and color[2 - channel] < 40)
        assert pixels > area / 6, (pixels, area, channel)

    click("Webcam")
    one = page.get_by_label("Camera 1 input")
    two = page.get_by_label("Camera 2 input")
    two.select_option("blue")
    page.get_by_label("Depth inference").select_option("webgpu")
    page.get_by_label("Color", exact=True).select_option("rgb")
    page.get_by_role("navigation").get_by_role("button", name="Start webcams").click()
    views = page.locator(".scene:visible canvas")
    expect(page.locator(".scene-status").get_by_text("Unaligned scans")).to_be_visible(timeout=15000)
    alignment = page.get_by_role("status", name="Room alignment")
    expect(alignment).to_contain_text("0 of 18", timeout=20000)
    assert page.evaluate("rig.models") == ["webgpu", "webgpu", "wasm"]
    click("Copy camera status")
    report = page.evaluate("window.report")
    assert "Camera 1 · running" in report and "Camera 2 · running" in report and "576×432" in report, report
    assert {"red", "blue"}.isdisjoint(report.split())
    expect(page.get_by_role("button", name="Export PLY")).to_be_disabled()
    expect(views).to_have_count(1)
    expect(page.locator(".scene:visible").get_by_text("Cam 1", exact=True)).to_be_visible()
    expect(page.locator(".scene:visible").get_by_text("Cam 2", exact=True)).to_be_visible()
    # Unaligned orbit is one actual canvas with pixels from both devices.
    image = Image.open(io.BytesIO(views.screenshot())).convert("RGB")
    for channel in [0, 2]:
        pixels = sum(n for n, c in image.getcolors(image.width*image.height) if c[channel] > 190 and c[2-channel] < 40)
        assert pixels > 1000, (pixels, channel)
    click("Front")
    expect(views).to_have_count(2)
    check_color(views.first, 0)
    check_color(views.last, 2)
    click("Pause observations")
    for name, channel in [("Camera 2", 2), ("Camera 1", 0)]:
        click(name)
        expect(views).to_have_count(1)
        check_color(views, channel)
    assert page.evaluate("rig.tracks.length") == 2
    click("Both")
    click("Resume observations")
    page.evaluate("rig.room = true")
    expect(alignment).to_contain_text("fixed room anchors", timeout=30000)
    expect(views).to_have_count(1)
    click("Pause observations")
    for label, expected in [("Both", 55296), ("Camera 1", 27648), ("Camera 2", 27648)]:
        click(label)
        with page.expect_download() as download:
            click("Export PLY")
        contents = Path(download.value.path()).read_text()
        assert f"element vertex {expected}\n" in contents
    page.evaluate("rig.room = false")
    click("Swap camera inputs")
    expect(one).to_have_value("blue")
    expect(two).to_have_value("red")
    expect(views).to_have_count(2)
    check_color(views.first, 2)
    check_color(views.last, 0)
    page.evaluate("rig.tracks.find(t => t.readyState==='live' && t.getSettings().deviceId==='blue').dispatchEvent(new Event('ended'))")
    expect(page.get_by_text("Camera 2 live")).to_be_visible()
    expect(views).to_have_count(1)
    check_color(views, 0)
    click("Start camera 1")
    expect(views).to_have_count(2)
    click("Stop camera 2")
    one.select_option("red")
    expect(one).to_have_value("red")
    expect(page.get_by_text("Webcam running")).to_be_visible()
    check_color(views, 0)
    click("Stop webcam")
    assert page.evaluate("rig.tracks.every(t => t.readyState === 'ended')")
    assert not errors, errors
    print("Verified two independent 3D views, CPU retry, alignment, PLY exports, swapping, disconnect and live input changes.")


if __name__ == "__main__":
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=shutil.which("chromium"), args=["--enable-unsafe-swiftshader"])
        check(browser.new_page(), sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4173/")
        browser.close()
