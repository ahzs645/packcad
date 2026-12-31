# Render studio

Select a folding step in the 3D editor and open **Render**. Opening the studio pauses playback and uses a snapshot of the current pose. A pending solve or print map must finish before a render can start.

## Compose and export

- Drag to orbit, scroll to zoom and right-drag to pan. **Views** provides front, back, left, right, top, bottom and corner views. **Reset preview view** recenters the package while preserving its projection. **Reset camera** also restores the default projection and lens.
- Choose perspective or orthographic. The preview follows the export aspect even in a tall or narrow window. Choose a preset shape or **Custom** for an independent width and height.
- **Placement** rotates about X, Y and Z. Height is clearance above the floor as a percentage of the model diameter. The camera tracks the product as it moves. The floor disappears when viewed from below.
- **Background** offers solid color or transparency. Turn the floor off for an exact flat background or a clean cutout. The opaque studio floor curves up behind the subject. A transparent floor contributes a shadow only. Its shadow uses a separate raster pass.
- **Lighting** controls exposure, key angle, key and fill intensity, and ambient light. The preview uses real-time lighting and soft shadows. A traced image can show different reflections, shadows and light bouncing between panels.

| Image preset | Method | Default denoising |
| --- | --- | --- |
| Screenshot | Raster at the selected output size | Off |
| Test | 40 samples, 3 bounces | On |
| Standard | 150 samples, 3 bounces | On |
| High | 500 samples, 3 bounces | On |

The default is **Standard, 1200 × 900 px**. Use **Screenshot** to check framing quickly. Still images support 16–4096 pixels per side, subject to available memory. **Renderer** allows custom samples and bounces. **Finish sampling** keeps the next complete sample and proceeds to denoising if selected. **Cancel** discards the job. If denoising fails, the image remains downloadable and a warning explains what happened.

The gallery holds the last five PNGs and the latest turntable in memory for the active document. Closing and reopening the studio keeps them. Switching documents or reloading the app clears them. Download files you want to keep. **Use settings** reapplies the saved view and controls to the current model. It leaves the document's artwork, finishes and folding step intact.

## Print finishes

Open **Artwork → Print finishes** or **Render → Print finishes**. Select **Exterior** or **Interior**, then add up to eight layers per side. Both panels edit the same project settings. You can change strength and order, disable a layer, remove it or undo the edit in the editor.

- **Foil** adds metallic reflection with a selectable tint.
- **Emboss** and **Deboss** use normal maps to suggest raised or recessed ink without changing the fold geometry.
- **Spot UV** adds a glossy clearcoat. **Soft touch** adds a rough, low-gloss surface with sheen.

Use all printed areas, light or dark ink, or a grayscale mask. White applies a masked finish and black leaves the underlying print unchanged. Use **Invert mask** to reverse coverage. PNG, JPEG, WebP and SVG masks up to 8 MB are rasterized to embedded PNG with a maximum edge of 2048 px. The mask uses the artwork coordinate system. Finishes are visual approximations, unsuitable for measuring physical relief.

Artwork and finishes follow the visible solid artwork mode. Use **Flip exterior / interior** to swap both sides. Finish layers and masks are saved in local drafts, project JSON and embedded project data. **File → Export 3D Model** includes the current stock and visible printed surfaces. A glTF viewer needs support for the material extensions to show clearcoat and sheen. Editor guides, selection highlights and the studio floor are omitted.

## Turntable

Select **Turntable**. Each export rotates the model through 360° from the current pose, using the real-time studio lighting. It does not animate folding steps. The duration is 1–12 whole seconds, the frame rate is 1–30 fps, and each edge can be up to 1920 px.

| Format | Requirements and transparency |
| --- | --- |
| MP4 | WebCodecs H.264 encoder and even dimensions. Transparent areas are filled with the chosen background color. |
| GIF | Animated palette image with one-bit transparency. |
| PNG sequence | ZIP of numbered frames with full alpha. |

GIF and ZIP are limited to 120 million pixels across all frames. Use smaller dimensions or fewer frames if an export exceeds the limit. Use HTTPS or localhost for browser media APIs.

## Import and save safely

**Import Dieline** and dropping an SVG or DXF open a preview before replacing the design. Check its dimensions, panel count, cut edges, creases and skipped segments. Closed boundaries are cuts, shared edges become creases. Per-stroke settings allow mountain, valley or ignored lines. The first fold can start flat or use a 45° or 90° target. This is a starting pose. Review individual angles for a complex net.

**Replace dieline** retains the board settings, creates fresh geometry and steps, and clears artwork from the old net. One Undo restores the previous design. Use **Open Project** for a saved PackCAD project. SVG imports support common vector primitives, transforms and paths. Convert text and unsupported design effects to paths first. Set explicit physical dimensions for predictable scale. Unitless SVG pixels use PackCAD's 72 dpi convention.

Each draft has a revision. When another tab saves or deletes the same draft, the next stale save pauses and offers **Save a copy**, **Reload saved**, **Download JSON** or **Decide later**. A copy preserves both versions. Reload discards local edits and requires the saved draft to still exist. **Decide later** keeps the local edits in memory with autosave paused. Resolve the conflict or download a backup before leaving the page. Drafts are local to the browser and origin.

## Integration

PackCAD supplies the stock, print meshes, folding logic and React interface. Atelier supplies the reusable preview, camera rig, finish maps, still renderer, turntable encoding and denoiser. Its Vite plugin shares chunks between the studio worker and the local fallback. The viewer-only build excludes the studio, encoders and denoiser weights. It can still show print finishes.

The render worker needs WebGL 2 and OffscreenCanvas. The studio can fall back to the local renderer if the worker cannot start or the scene requires local handling. **Renderer → Use local renderer** forces that path. A local render may temporarily block interaction. Automatic mode reports the active backend while rendering. Image data and exports stay on the device.

## Browser checks

Build the app first. The optional smoke tests require Python 3.10+, Playwright, Pillow and a Chromium build with WebGL 2 and H.264 encoding. The script serves files directly to an isolated browser profile with external requests blocked. It never opens the user's browser profile.

```sh
pnpm build
python3 -m pip install playwright Pillow
python3 -m playwright install chromium
python3 scripts/check-studio.py dist
```

Use `--chrome /path/to/chromium` to select a system executable, `--mesa` for Linux software rendering, and `--base /packcad/` for a build made with `BASE_PATH=/packcad/`. Choose `--check assets`, `studio`, `finishes`, `imports`, `drafts`, `visibility` or `timing` for one case. Use `--check startup` to record initial and restored JavaScript sizes from an older build without asserting the new features. The timing check measures 50 ms timer gaps during a 320 × 240 render with 12 samples, three bounces and denoising off. Compare repeated runs on the same browser and device with other GPU work stopped. It records responsiveness separately from elapsed time.
