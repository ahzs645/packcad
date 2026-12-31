# PackCAD

PackCAD is a React 19 packaging editor built on the local Atelier engine. It imports the
bundled MailerBox PackCAD/FOLD document, solves its rigid-origami fold sequence, renders the
result through Atelier's imperative three.js viewport, records edits in Atelier history, and
exports the folded model or flat dieline.

See [Render studio](docs/studio.md) for camera and light controls, print finishes, transparent PNGs,
turntable exports, dieline import, draft conflicts and browser checks.

## Repository map

- `packages/fold-solver/` — app-owned rigid-origami solvers, folding player, thickness rules,
  worker, tests, and the MailerBox golden fixture.
- `packages/packcad-format/` — app-owned PackCAD/FOLD project parsing, SVG crease assignment,
  material taxonomy, and the `PackagingProject` document content type.
- `src/model/` — Atelier command registrations and the PackCAD-to-Atelier drawing adapter.
- `src/render/` — app-owned folded mesh construction and fold-line presentation rules.
- `src/components/` — focused toolbar, inspector, operation, material, and viewport panes.
- `src/viewer/` — the embeddable viewer (`viewer.html`): one project folded and played, with
  no editor, driven from its address and window messages. See [Embedding the viewer](docs/embed.md).

Atelier packages are sibling `link:` dependencies. Check out `atelier/` next to `packcad/` at the
revision pinned in [CI](.github/workflows/ci.yml). Use Node 22.13 or newer and pnpm 9.
`three` is pinned to `0.188.0`,
and Vite deduplicates it so the viewport and application always share one runtime instance.

## Commands

```sh
(cd ../atelier && pnpm install --frozen-lockfile)
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

Validation uses strict TypeScript, Vitest, and ESLint. `pnpm build` also produces the Vite
production bundle. Run `pnpm dev` for local editing or `pnpm preview` to serve a production build.

## Folding samples

Open **Sample Library** and choose **Paper solids** for the five Platonic solids,
three prisms, a square pyramid, a rectangular box, a truncated tetrahedron,
and a cuboctahedron. The **Packaging** filter includes the open tray and the
existing carton and sleeve samples. Use **Reset folding** and **Play folding
simulation** to watch a sample assemble.

The new nets are original PackCAD layouts. [MathWorld's Platonic solid reference](https://mathworld.wolfram.com/PlatonicSolid.html),
[Paper Models of Polyhedra](https://www.polyhedra.net/en/selection.php?sl=index),
and [Made Good Designs' shape-net catalog](https://madegooddesigns.com/tools/shape-nets/)
cover related paper models, including the Archimedean solids and prisms.

Use **File → Export PDF Project…** to print a dieline and reopen it later with
its folding animation. Print at actual size, cut the outer edges, score the
creases, and tape the matching seams from the inside as you close the model.
Select **Glue-stick nets** for the same 13 shapes with tapered adhesive tabs.
Each numbered tab mates with the edge carrying the same number. Pre-fold the
tabs inward and apply glue to the printed side. Close the seams one at a time
while you can still press each tab against its receiving panel. SVG and PDF
exports include the paired seam numbers.

The folding tests check hinge angles, panel rigidity, and closed cut seams.
They also sample panel-interior intersections at 5% increments throughout
playback. These checks use thin, rigid panels and omit paper thickness and tape.

### Multi-piece folding

In **Sample Library → Multi-piece models**, open **Jjaemu Paper Car**. The model follows the
seven cutouts on the reference sheet. The body strip, nose shell, rump shell, and wheels fold
in four chapters. The fifth chapter seats the two shells and mounts W1–W4 on the belly.
Choose **Reset folding** and **Play folding simulation**, or use the play button beside a chapter heading to play just that chapter.

Choose a step and open **View → Inspector** to edit its chapter or assign a mount under
**Connect pieces in this step**. Moving a mount to a different step carries its registration
point and orientation with it. The project saves these assignments in JSON and project PDFs.
To use the original photographed coat, upload the full uncropped reference sheet as front
artwork at the default placement. The sample includes an illustrated coat.

The illustrated A4 cut sheet has paired seam numbers, mountain and valley scores, and
assembly instructions on page two. Print page one at 100%.
[Preview the assembled car](public/examples/jjaemu-paper-car.png) · [Download the printable project](public/examples/jjaemu-paper-car.packcad.pdf)

## Printed instructions and vector views

These are drawn from the fold model itself, so changing a step changes its picture.

- **File → Export Net + Instructions PDF…** writes the net at true size with its print, then a
  numbered drawing for each folding step. Letter or A4 follows the browser's locale, and a net too
  large for one sheet is tiled. The project is embedded, so the PDF opens and folds in PackCAD.
- **File → Export Instructions SVG…** puts every step on one sheet to edit elsewhere.
- **File → Export 3D View as SVG…** draws what the 3D view shows, from its camera, at the current
  moment of the folding.

Any project works as it is: headings come from the step names, wording from the creases, views from
where the moving panels are, and arrows from the paths they take. To change a step, choose it and
open **View → Inspector → Printed Instruction**. It sets the heading, the text, the view (**Use 3D
view** takes the one on screen), how far through the step it is drawn, whether it is a close-up,
and whether it is drawn as part of the step before. The live preview needs a hinged model.
These choices are saved with the project as `instruction` on each folding operation.

The lines are not traced from a rendered picture. `src/illustration/hiddenLine.ts` cuts each edge
exactly where a nearer panel covers it, so they stay sharp at any size. Paper thickness is not drawn.

**Sample Library → Canada Post Mailbox** has its own wording and views for every step.
`scripts/generate-canada-post-mailbox.py` rebuilds it from the SketchUp file it came from.
[Download its net and instructions](public/examples/canada-post-mailbox.packcad.pdf)

### Following them in 3D

A PDF from PackCAD carries its project, so it can be opened again as instructions that move:

- Open `viewer.html` beside the app and choose or drop the PDF. It goes through the same numbered
  steps, with the same wording and views, folding one step at a time. The file stays on the device.
- **File → Follow Instructions in 3D…** does the same for the project you have open.
- **File → Add project to PDF…** puts the project, instructions included, into a PDF made elsewhere,
  such as artwork from Illustrator. Open the matching project first; the net is not read off the page.
- The instruction pages print the viewer's address as a link when the app is served over HTTPS.

A PDF saved again by another program, or printed to a new one, may lose the project.

## Reopenable PDF projects

- **File → Export PDF Project…** exports the tiled dieline with the complete editable project
  embedded in the PDF.
- **File → Add project to PDF…** attaches the current project to an existing artwork PDF,
  preserving its visible pages, and downloads a new `.packcad.pdf` file.
- **File → Open Project…**, or dropping the PDF onto PackCAD, restores the embedded project,
  including artwork, material settings, geometry, and folding stages.

The PDF remains viewable and printable in ordinary PDF readers. Folding playback and editing
run in PackCAD. Keep the original download: printing to a new PDF or removing attachments may
discard its editable data. An ordinary PDF without project data cannot restore a fold model.
See [PDF project format and workflows](docs/project-pdf.md) for details.

## Solver API shape

`@packcad/fold-solver` exposes an honest synchronous API (`foldNewton`, `foldNewtonSequence`,
`solveFoldTimeline`, `createFoldingPlayer`, and related helpers). Atelier's `SolverPlugin`
contract is a continuous async `step(dt)` runner. PackCAD instead needs an immediate,
deterministic scrub solve followed by a persistent settled solve, so wrapping it as a
`SolverHandle` would hide rather than model its lifecycle.

## R2 triangulation golden

The solver imports `triangulateFace` from `@atelier/geometry`; no `cdt2d` copy remains. The
MailerBox golden records all 100 final Newton-solved vertex positions at eight decimal places.
The migrated run currently reports:

- maximum relative edge error: `5.073250553591979e-8`
- maximum angular error: `0.000005204858961581021°`

The original `packager` comparison could not be executed in the current network-restricted
workspace because `packager/node_modules` is absent and `cdt2d` is not available locally.
This is explicitly **not** a claim of numerical equality with the old `cdt2d` run. Re-run the
original comparison in an environment where `packager` dependencies are installed before
accepting R2.

## Keyboard and interaction

- `Cmd+Z` / `Ctrl+Z` — undo the last command.
- `Cmd+Shift+Z` / `Ctrl+Shift+Z` — redo.
- In 3D, drag to orbit, scroll to zoom, and click the package to select its source face.
- The 2D toggle displays the same folded-scene graph with Atelier's `projection: "2d"`.

## Engine integration notes

- `PickService` returns the rendered triangle index, which maps cleanly through
  `faceIndexByTriangle` to a PackCAD face.
- `ViewportCanvas` only reacts to projection changes. Camera presets, scene contents, and fit
  still require imperative effects; that is appropriate, but a documented React scene
  ownership example would reduce integration work.
- Atelier I/O's neutral `Drawing` makes SVG, DXF, HPGL, tiled PDF, and PNG exports mechanical.
- The engine has no helper that owns and disposes a multi-material application mesh as one
  unit. PackCAD therefore performs explicit geometry/material disposal beside its scene builder.
- `@atelier/io/three` exports a scene object directly, which fits glTF export well.

## Migration parity

The product UI now includes document open/save, local drafts and recovery, share routes,
front/back artwork placement, animated folding playback, crease and locked-face editing,
operation controls, and screen-space cut/crease rendering.

The folded viewport also preserves the source presentation details that are easy to lose in
an engine migration: faint occluded-edge passes, thick hover/selection strokes, locked and
selected face tints, resize-aware line resolution, physical board thickness, and corrugated
cut-edge materials. Source-driven playback runs on a fixed solver clock so its speed does not
change with renderer cost or display refresh rate.

Legacy route-level diagnostic `data-*` attributes and the removed F1 descriptor scaffolding
remain intentionally out of scope.
