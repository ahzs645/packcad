"""Smoke-test a production PackCAD build in an isolated Chromium profile.

Requires Playwright for Python and Pillow. No network, HAR or backend is used.
See docs/studio.md for examples. Supports a GitHub Pages subdirectory via --base.
"""
import argparse
import gzip
import io
import json
import mimetypes
import os
import re
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

ORIGIN = "http://localhost:4198"


def button(scope, label):
    return scope.get_by_role("button", name=label, exact=True).first


def number(scope, label, value):
    field = scope.locator(f'input[type=number][aria-label^="{label}"]').first
    field.fill(str(value))
    field.press("Tab")


def toggle(scope, label, checked):
    scope.get_by_role("checkbox", name=label, exact=True).set_checked(checked)


def select(scope, label, value):
    scope.get_by_role("combobox", name=label, exact=True).select_option(value=value)


def file_download(page, title):
    page.get_by_role("menuitem", name="File", exact=True).first.click()
    with page.expect_download() as event:
        page.get_by_role("menuitem", name=re.compile("^" + title)).first.click()
    return json.loads(event.value.path().read_bytes())


def settled(page):
    page.locator('[data-fold-playing="false"]').wait_for(state="attached")
    button(page, "Toggle Sidebar").click()
    page.locator('button[title="Folding Keyframe 5"]').first.click()
    page.wait_for_timeout(1800)


def open_studio(page):
    button(page, "Render Beta").click()
    dialog = page.get_by_role("dialog", name="Render", exact=True)
    dialog.locator("canvas.active").wait_for()
    return dialog


def export(page, dialog, extension="PNG"):
    button(dialog, "Start Render" if extension == "PNG" else "Export turntable").click()
    page.wait_for_function("""ext => document.querySelector('.rs-error')
        || document.querySelector('.rs-result button.rs-primary')?.innerText.includes(ext)""",
        arg=extension, timeout=600_000)
    if dialog.locator(".rs-error").count():
        raise AssertionError(dialog.locator(".rs-error").first.inner_text())
    with page.expect_download() as event:
        button(dialog, "Download " + extension).click()
    data = event.value.path().read_bytes()
    description = dialog.locator(".rs-result-actions small").inner_text()
    if dialog.locator(".rs-warning").count():
        description += " " + dialog.locator(".rs-warning").inner_text()
    button(dialog, "Live preview").click()
    return data, description


def check_studio(page):
    dialog = open_studio(page)
    assert dialog.locator('input[aria-label^="Width"]').first.input_value() == "1200"
    assert dialog.locator('input[aria-label^="Height"]').first.input_value() == "900"
    assert button(dialog, "Standard").get_attribute("aria-pressed") == "true"
    page.set_viewport_size({"width": 390, "height": 844})
    assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
    assert button(dialog, "Start Render").bounding_box()["y"] < 844
    page.set_viewport_size({"width": 1440, "height": 940})
    # Capture the negotiated backend, even if a screenshot finishes in one frame.
    page.evaluate("""() => {
      window.backends = [];
      new MutationObserver(() => {
        const text = document.querySelector('.rs-progress')?.innerText;
        const name = text?.match(/Worker|Local/)?.[0];
        if (name && window.backends.at(-1) !== name) window.backends.push(name);
      }).observe(document.querySelector('.render-dialog'), {childList:true, subtree:true, characterData:true});
    }""")
    number(dialog, "Width", 240)
    toggle(dialog, "Studio floor", False)
    dialog.locator("summary").filter(has_text="Renderer").first.click()
    number(dialog, "Samples", 4)
    toggle(dialog, "Denoise final image", False)
    results = {}
    for color in ["#ffffff", "#7cc1ee"]:
        field = dialog.locator('input[aria-label="Background Color"]')
        field.fill(color)
        field.press("Tab")
        data, _ = export(page, dialog)
        image = Image.open(io.BytesIO(data)).convert("RGBA")
        expected = tuple(bytes.fromhex(color[1:])) + (255,)
        assert image.size == (240, 180)
        assert all(image.getpixel((x, y)) == expected for x in (0, 239) for y in (0, 179))
        assert image.getpixel((120, 90)) != expected
        results[color] = list(expected)

    toggle(dialog, "Transparent background", True)
    toggle(dialog, "Studio floor", True)
    toggle(dialog, "Denoise final image", True)
    data, description = export(page, dialog)
    assert "Denoised" in description, description
    alpha = Image.open(io.BytesIO(data)).convert("RGBA").getchannel("A")
    assert alpha.getextrema() == (0, 255)
    results["partialAlpha"] = sum(alpha.histogram()[1:-1])
    assert results["partialAlpha"] > 0

    button(dialog, "Screenshot").click()
    select(dialog, "Camera Type", "orthographic")
    select(dialog, "Aspect Ratio", "9:16")
    toggle(dialog, "Studio floor", False)
    page.wait_for_function("""() => {
      const rect = document.querySelector('.rs-body canvas.active').getBoundingClientRect();
      return Math.abs(rect.width / rect.height - 9 / 16) < .005;
    }""")
    for angle in ["Bottom", "Back", "Front"]:
        select(dialog, "Standard view", angle)
        data, _ = export(page, dialog)
        image = Image.open(io.BytesIO(data)).convert("RGBA")
        x, y, right, bottom = image.getchannel("A").getbbox()
        assert x > 0 and y > 0 and right < image.width and bottom < image.height
        results[angle] = [x, y, right, bottom]
    assert dialog.locator(".rs-gallery button").count() == 5
    button(dialog, "Render 4").click()
    button(dialog, "Use settings").click()
    assert dialog.get_by_role("combobox", name="Camera Type").input_value() == "orthographic"
    button(dialog, "Render 5").click()
    button(dialog, "Remove render").click()
    assert dialog.locator(".rs-gallery button").count() == 4

    select(dialog, "Aspect Ratio", "4:3")
    number(dialog, "Width", 240)
    select(dialog, "Standard view", "Corner")
    dialog.locator("summary").filter(has_text="Placement").first.click()
    number(dialog, "Rotate X", 50)
    number(dialog, "Rotate Z", -25)
    number(dialog, "Model height", 100)
    button(dialog, "Turntable").click()
    number(dialog, "Seconds", 1)
    number(dialog, "FPS", 8)
    for fmt, ext in [("gif", "GIF"), ("frames", "ZIP"), ("mp4", "MP4")]:
        select(dialog, "Format", fmt)
        data, description = export(page, dialog, ext)
        assert "8 frames" in description
        results[ext] = len(data)
        if ext == "GIF":
            image = Image.open(io.BytesIO(data))
            assert image.n_frames == 8 and image.size == (240, 180)
            assert image.convert("RGBA").getpixel((0, 0))[3] == 0
        if ext == "MP4":
            assert data[4:8] == b"ftyp"
        if ext == "ZIP":
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                assert archive.namelist() == [f"frame-{n:04d}.png" for n in range(1, 9)]
                assert len({f.CRC for f in archive.infolist()}) == 8
                for name in archive.namelist():
                    frame = Image.open(io.BytesIO(archive.read(name)))
                    assert frame.size == (240, 180)
                    x, y, right, bottom = frame.convert("RGBA").getchannel("A").getbbox()
                    assert x > 0 and y > 0 and right < frame.width and bottom < frame.height
    assert page.evaluate("window.backends") == ["Worker"]
    button(dialog, "Image").click()
    button(dialog, "Reset placement").click()
    button(dialog, "Screenshot").click()
    page.evaluate("""() => {
      window.Worker = class extends Worker {
        constructor(url, options) {
          if (options?.name === 'Atelier studio') throw new Error('Blocked for fallback test');
          super(url, options);
        }
      }
    }""")
    data, _ = export(page, dialog)
    assert Image.open(io.BytesIO(data)).size == (240, 180)
    results["backends"] = page.evaluate("window.backends")
    assert results["backends"] == ["Worker", "Local"]
    button(dialog, "Close render dialog").click()
    return results


def check_finishes(page):
    button(page, "Artwork").click()
    page.locator(".pf-sides button").last.click()
    select(page, "Add finish", "foil")
    page.keyboard.press("Control+z")
    page.locator(".pf-item").first.wait_for(state="hidden")
    page.keyboard.press("Control+Shift+z")
    page.locator(".pf-item").first.wait_for()
    select(page, "Add finish", "emboss")
    dialog = open_studio(page)
    dialog.locator("summary").filter(has_text="Print finishes").first.click()
    select(dialog, "Add finish", "soft-touch")
    select(dialog, "Add finish", "spot-uv")
    mask = b'''<svg xmlns="http://www.w3.org/2000/svg" width="128" height="64">
      <rect width="128" height="64" fill="#000"/><rect width="64" height="64" fill="#fff"/></svg>'''
    dialog.locator('input[aria-label="Upload Spot UV mask"]').set_input_files(
        {"name": "mask.svg", "mimeType": "image/svg+xml", "buffer": mask})
    dialog.get_by_text("mask.svg", exact=True).wait_for()
    dialog.locator("canvas.active").wait_for()
    number(dialog, "Width", 480)
    button(dialog, "Screenshot").click()
    worker, _ = export(page, dialog)
    dialog.locator("summary").filter(has_text="Renderer").first.click()
    toggle(dialog, "Use local renderer", True)
    local, _ = export(page, dialog)
    button(dialog, "Close render dialog").click()
    a, b = (Image.open(io.BytesIO(data)).convert("RGB") for data in (worker, local))
    error = max(ImageStat.Stat(ImageChops.difference(a, b)).mean)
    assert error < 1, error

    model = file_download(page, "Export 3D Model")
    assert {"KHR_materials_clearcoat", "KHR_materials_sheen"} <= set(model["extensionsUsed"])
    assert any(m.get("normalTexture") for m in model["materials"])
    original = file_download(page, "Save Project JSON")
    layers = original["artwork"]["finishes"]
    assert layers["front"][1]["maskDataUrl"].startswith("data:image/png;base64,")
    button(page, "Flip exterior / interior").click()
    flipped = file_download(page, "Save Project JSON")
    assert flipped["artwork"]["finishes"] == {"front": layers["back"], "back": layers["front"]}
    # Embedded source artwork should be shared when the two sides are flipped.
    assert len(json.dumps(flipped)) <= len(json.dumps(original)) + 1024
    page.get_by_role("menuitem", name="File", exact=True).first.click()
    with page.expect_file_chooser() as chooser:
        page.get_by_role("menuitem", name=re.compile("Open Project")).first.click()
    chooser.value.set_files({"name": "finished.packcad.json", "mimeType": "application/json",
                             "buffer": json.dumps(original).encode()})
    page.get_by_text("Opened project: finished.packcad.json", exact=True).first.wait_for()
    assert file_download(page, "Save Project JSON")["artwork"]["finishes"] == layers
    return {"extensions": model["extensionsUsed"], "normalMap": True, "maxChannelMeanDifference": error,
            "layers": {side: [layer["type"] for layer in stack] for side, stack in layers.items()}}


def check_import(page):
    # The two score endpoints are T-junctions on unbroken cut lines.
    net = b'''<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">
      <rect width="200" height="100" stroke="#f00"/>
      <path stroke="#00f" d="M100 0 V100"/></svg>'''
    original = file_download(page, "Save Project JSON")
    dialog = page.get_by_role("dialog", name="Import dieline")
    page.locator(".sidebar input[type=file]").first.set_input_files(
        {"name": "net.svg", "mimeType": "image/svg+xml", "buffer": net})
    dialog.locator(".net-preview").wait_for()
    assert "200 × 100 mm" in dialog.inner_text() and "2 panels" in dialog.inner_text()
    select(dialog, "First fold angle", "90")
    button(dialog, "Replace dieline").click()
    dialog.wait_for(state="hidden")
    project = file_download(page, "Save Project JSON")
    model = project["foldModel"]
    assert len(model["facesVertices"]) == 2 and len(model["keyframes"]) == 1
    assert list(model["keyframes"][0]["creaseAnglesDeg"].values()) == [90]
    assert project["design"] != original["design"]
    page.keyboard.press("Control+z")
    assert file_download(page, "Save Project JSON") == original
    page.keyboard.press("Control+Shift+z")
    assert file_download(page, "Save Project JSON") == project
    return {"faces": len(model["facesVertices"]), "angle": 90, "undoRedo": True}


def check_drafts(page, root):
    other = page.context.new_page()
    other.goto(root)
    button(other, "Dismiss restore notice").click()
    settled(other)
    page.bring_to_front()
    button(page, "Artwork").click()
    color = page.locator(".sidebar input[type=color]").first
    color.fill("#136ac0")
    color.press("Tab")

    def records():
        return page.evaluate("""() => new Promise((resolve, reject) => {
          const req = indexedDB.open('packcad-documents');
          req.onsuccess = () => {
            const db = req.result;
            const docs = db.transaction('documents').objectStore('documents').getAll();
            docs.onsuccess = () => {
              resolve(docs.result.map(({name,snapshot}) => ({
                name, color:snapshot.artworkColor, thickness:snapshot.thicknessMm
              })).sort((a,b) => a.name.localeCompare(b.name)));
              db.close()
            };
            docs.onerror = () => reject(docs.error);
          };
          req.onerror = () => reject(req.error);
        })""")

    page.wait_for_timeout(2200)
    original = records()
    assert len(original) == 1 and original[0]["color"] == "#136ac0"
    other.bring_to_front()
    button(other, "Material + Thickness").click()
    thickness = other.get_by_role("slider", name=re.compile("^Thickness")).first
    thickness.fill("2.5")
    thickness.press("Tab")
    conflict = other.get_by_role("dialog", name="Draft changed in another tab")
    conflict.wait_for()
    assert records() == original
    button(conflict, "Save a copy").click()
    conflict.wait_for(state="hidden")
    result = records()
    assert len(result) == 2 and original[0] == result[0]
    assert result[1]["thickness"] == 2.5 and result[1]["color"] != "#136ac0"
    other.close()
    return result


def measure_startup(page, dist, files):
    def size():
        return {"decodedBytes": sum(files.values()), "paths": sorted(files),
                "gzip6Bytes": sum(len(gzip.compress((dist / name).read_bytes(), compresslevel=6, mtime=0))
                                  for name in files)}
    result = {"fresh": size()}
    files.clear()
    page.reload()
    button(page, "Dismiss restore notice").click()
    settled(page)
    result["restored"] = size()
    result["weights"] = {str(f.relative_to(dist)): f.stat().st_size for f in dist.rglob("*.tza")}
    return result


def check_assets(page, dist, files):
    result = measure_startup(page, dist, files)
    fresh = result["fresh"]["paths"]
    assert not any(re.search("RenderDialog-|sampleLibrary-|render.worker-|gifenc-", name) for name in fresh)
    assert any("mailer-" in name for name in fresh)
    assert not any(re.search("RenderDialog-|sampleLibrary-|mailer-", name) for name in result["restored"]["paths"])
    button(page, "Sample Library").click()
    page.locator(".sample-card").first.wait_for()
    result["sampleCount"] = page.locator(".sample-card").count()
    assert result["sampleCount"] == 36
    button(page, "Sample Library").click()
    model = file_download(page, "Export 3D Model")
    material_maps = [m.get("pbrMetallicRoughness", {}).get("baseColorTexture", {}).get("index")
                     for m in model["materials"] if "artwork" in m.get("name", "").lower()]
    result["glTF"] = {"images": len(model["images"]), "meshCount": len(model["meshes"]),
                      "mappedMaterials": sum("baseColorTexture" in m.get("pbrMetallicRoughness", {})
                                             for m in model["materials"])}
    assert result["glTF"]["mappedMaterials"] >= 4 and result["glTF"]["images"] >= 4
    if material_maps:
        assert len(set(material_maps) - {None}) >= 2
    weights = sorted(Path(name).stem.split("-")[0] for name in result["weights"])
    assert weights == ["rt_ldr", "rt_ldr_calb_cnrm"]
    return result


def measure_visibility(browser, serve, errors, root):
    """Force both views outside the viewport while preserving their layout."""
    ctx = browser.new_context(viewport={"width": 1024, "height": 720}, device_scale_factor=1,
                              service_workers="block", locale="en-US")
    ctx.route("**/*", serve)
    page = ctx.new_page()
    page.on("pageerror", lambda err: errors.append(str(err)[:160]))
    page.add_init_script("""(() => {
        const proto = WebGL2RenderingContext.prototype;
        window.calls = {'3d': 0, '2d': 0};
        for (const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']) {
            const original = proto[name];
            proto[name] = function(...args) {
                const v = this.canvas?.closest?.('[data-view-mode]')?.dataset.viewMode;
                if (v in window.calls) window.calls[v]++;
                return original.apply(this, args);
            };
        }
    })()""")
    page.set_default_timeout(180000)
    page.goto(root)
    page.locator('[data-fold-playing="false"]').wait_for(state="attached")
    page.get_by_role("button", name="Toggle Sidebar", exact=True).first.click()

    def switch(n):
        page.locator(f'button[title="Folding Keyframe {n}"]').first.click()
        page.wait_for_timeout(2400)

    def count_and_reset():
        return page.evaluate("""()=> {
            const result = window.calls;
            window.calls = {'3d': 0, '2d': 0};
            return result;
        }""")

    switch(5)
    switch(3)
    startup = count_and_reset()
    canvases = page.locator('[data-view-mode] canvas')
    canvases.evaluate_all("els => els.forEach(e => e.style.transform='translateY(-300vh)')")
    page.wait_for_timeout(1000)
    bottoms = canvases.evaluate_all("els => els.map(e=>e.getBoundingClientRect().bottom)")
    assert len(bottoms) == 2 and max(bottoms) < 0
    count_and_reset()
    switch(2)
    switch(5)
    page.wait_for_timeout(1500)
    hidden = count_and_reset()
    canvases.evaluate_all("els => els.forEach(e => e.style.transform='')")
    page.wait_for_timeout(2000)
    restored = count_and_reset()
    switch(4)
    visible = count_and_reset()
    ctx.close()
    assert min(visible.values()) > 0, "Both panes must draw for the visible control"
    assert sum(hidden.values()) == 0 and min(restored.values()) > 0
    return dict(startup=startup, offscreen=hidden, backOnScreen=restored,
                visibleKeyframeChange=visible, bottomY=bottoms)


def measure_timing(page):
    """Time the small-render test on a local build without transmitting any data."""
    dialog = open_studio(page)
    dialog.locator("summary").filter(has_text="Renderer").first.click()
    for key, value in (("Width", "320"), ("Samples", "12")):
        field = dialog.locator(f'input[aria-label^={key}]').first
        field.fill(value)
        field.press("Tab")
    dialog.get_by_role("checkbox", name="Denoise final image").uncheck()
    assert dialog.locator('input[aria-label^=Height]').first.input_value() == "240"
    start = dialog.get_by_role("button", name="Start Render", exact=True).first
    page.wait_for_function("btn=>!btn.disabled", arg=start.element_handle())
    page.wait_for_timeout(1400)
    start.evaluate("""button => {
      button.addEventListener("click", () => {
        const start = performance.now();
        const probe = window.renderProbe = { start, last: start, gaps: [], tasks: [] };
        probe.observer = new PerformanceObserver(list => {
          for (const t of list.getEntries()) {
            if (t.startTime >= start) probe.tasks.push(Math.round(t.duration));
          }
        });
        probe.observer.observe({entryTypes: ["longtask"]});
        probe.timer = setInterval(() => {
          const now = performance.now();
          probe.gaps.push(now - probe.last);
          probe.last = now;
        }, 50);
      }, {capture: true, once: true});
    }""")
    start.click(timeout=600000)
    dialog.get_by_role("button", name="Download PNG", exact=True).first.wait_for(timeout=600000)
    return page.evaluate("""() => {
      const p = window.renderProbe;
      clearInterval(p.timer);
      p.observer.disconnect();
      const now = performance.now();
      p.gaps.push(now - p.last);
      return {
        width: 320, height: 240, samples: 12, bounces: 3, denoise: false, timerMs: 50,
        elapsedMs: Math.round(now - p.start),
        longestTimerGapMs: Math.round(Math.max(...p.gaps)),
        gapsOver250ms: p.gaps.filter(n => Math.round(n) > 250).length,
        longestTaskMs: Math.max(0, ...p.tasks), tasksMs: p.tasks
      };
    }""")


def main():
    cases = ("assets", "studio", "finishes", "imports", "drafts", "visibility", "timing")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--check", choices=(*cases, "startup", "all"), default="all")
    parser.add_argument("--base", default="/", help="Match BASE_PATH at build time")
    parser.add_argument("--chrome", help="Local Chromium executable")
    parser.add_argument("--mesa", action="store_true", help="Use headless Linux Mesa llvmpipe")
    args = parser.parse_args()
    base = "/" + (args.base.strip("/") + "/" if args.base.strip("/") else "")
    root = ORIGIN + base
    dist = args.dist.resolve()
    if not (dist / "index.html").is_file():
        parser.error("Build the PackCAD editor first.")
    files = {}
    errors = []

    def serve(route):
        request = route.request
        url = urlsplit(request.url)
        if request.method not in ("GET", "HEAD") or url.netloc != "localhost:4198" or not url.path.startswith(base):
            return route.abort()
        path = unquote(url.path[len(base):]) or "index.html"
        file = (dist / path).resolve()
        if not file.is_relative_to(dist) or not file.is_file():
            return route.abort()
        if request.method == "HEAD":  # The denoiser checks the local file before fetching its weights.
            return route.fulfill(status=200, headers={"content-length": str(file.stat().st_size)}, body=b"")
        body = file.read_bytes()
        if file.suffix == ".js":
            files[path] = len(body)
        return route.fulfill(body=body, content_type=mimetypes.guess_type(file)[0] or "application/octet-stream")

    opts = {"headless": True}
    if args.chrome:
        opts["executable_path"] = args.chrome
    if args.mesa:
        opts.update(args=["--ozone-platform=headless", "--use-gl=angle", "--use-angle=gl-egl",
                          "--enable-webgl", "--ignore-gpu-blocklist", "--enable-gpu", "--disable-dev-shm-usage"],
                    env={**os.environ, "EGL_PLATFORM": "surfaceless", "LIBGL_ALWAYS_SOFTWARE": "true",
                         "LP_NUM_THREADS": "3"})

    result = {}
    with sync_playwright() as playwright:
        for case in cases if args.check == "all" else [args.check]:
            files.clear()
            browser = playwright.chromium.launch(**opts)
            result["browser"] = browser.version
            try:
                if case == "visibility":
                    result[case] = measure_visibility(browser, serve, errors, root)
                    continue
                ctx = browser.new_context(viewport={"width": 1440, "height": 940}, device_scale_factor=1,
                                          service_workers="block", accept_downloads=True, locale="en-US")
                ctx.route("**/*", serve)
                ctx.on("page", lambda p: p.on("pageerror", lambda e: errors.append(str(e)[:180])))
                ctx.set_default_timeout(180_000)
                page = ctx.new_page()
                page.goto(root)
                settled(page)
                if case == "timing":
                    result[case] = measure_timing(page)
                elif case == "startup":
                    result[case] = measure_startup(page, dist, files)
                elif case == "assets":
                    result[case] = check_assets(page, dist, files)
                elif case == "studio":
                    result[case] = check_studio(page)
                elif case == "finishes":
                    result[case] = check_finishes(page)
                elif case == "imports":
                    result[case] = check_import(page)
                elif case == "drafts":
                    result[case] = check_drafts(page, root)
            finally:
                browser.close()
    result["pageErrors"] = errors
    print(json.dumps(result, indent=2))
    assert not errors, errors


if __name__ == "__main__":
    main()
