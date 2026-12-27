# Embedding the PackCAD viewer

`viewer.html` is PackCAD without the editor: one project, folded in the same viewport, with a
play / stage transport. It is meant to be put in an `<iframe>` by another site, which keeps
PackCAD's React 19, three.js and Atelier out of the host's own bundle.

## Building it

```sh
pnpm build:viewer                          # viewer only, into dist/
PACKCAD_ENTRY=viewer BASE_PATH=./ pnpm exec vite build --outDir ../host/public/packcad
```

`BASE_PATH=./` makes every asset URL relative, so the output works under any path. The viewer
needs the Atelier checkout next to PackCAD (`../atelier`), exactly as the editor does. A host
that vendors PackCAD as a git submodule can vendor Atelier beside it (for example
`vendor/packcad` and `vendor/atelier`), and the `link:../atelier/...` dependencies resolve
unchanged.

## The address

| Parameter    | Meaning                                                               | Default |
| ------------ | --------------------------------------------------------------------- | ------- |
| `project`    | URL of a `.packcad.json` or `.packcad.pdf`, relative to the viewer    | —       |
| `step`       | `final`, `setup`, a stage index, or a stage id                        | `final` |
| `autoplay`   | Play the folding sequence once loaded                                 | `0`     |
| `loop`       | After finishing, hold, then fold again                                | `0`     |
| `layout`     | `3d`, `2d`, `split`, `split-vertical`                                 | `3d`    |
| `controls`   | `0` hides the transport, for a host that draws its own                | `1`     |
| `background` | Viewport background as a hex colour (`f4f4f5` or `#f4f4f5`)           | theme   |
| `theme`      | `light` or `dark`: the toolbar, inset, labels and transport           | `light` |
| `speed`      | Playback speed: `1` is the editor's pace, `0.5` half as fast (0.1–8)  | `1`     |
| `guide`      | `1` goes through the written instructions one at a time               | `0`     |
| `camera`     | `follow` turns to each stage's moving panels; `fixed` stays put        | `follow` |

`guide=1` shows the project's written instructions in place of the transport: one numbered step at a
time with its text, folded and seen from its own view. It opens on the flat sheet unless `step` is
given, and folds at 0.4 of `speed`. `controls=0` hides it. Opened as a page of its own with no
`project`, the viewer asks the reader for a file instead, and guides them through it.

```html
<iframe src="packcad/viewer.html?project=../models/bus.packcad.pdf&autoplay=1"></iframe>
```

## The camera

With `camera=follow`, the viewer plans a shot for each folding stage before anything plays
(`src/viewer/foldCamera.ts`). A rigid timeline is solved at each stage's start, middle and end;
the panels that move are that stage's, and the shot keeps the whole package in frame across the
stage, aims a little toward those panels, and looks from the side they end up on — from below for
a floor closing underneath, from the rear for a rear profile. Each stage begins with a short eased
turn to its shot, and when the folding ends the camera comes back round to the view it started
from. Choosing a stage while paused turns to that stage's shot too. Orbiting or zooming during
playback hands the camera to the viewer until the next play. A model folded by the iterative
solver has no plan, and keeps the editor's behaviour: the camera stays put and frames the result
once it stops.

Turning takes up to 0.7 s, or 60% of a stage, so a slower `speed` (such as `0.5`) gives each
stage time to be seen after the camera arrives.

## Messages

Commands are posted to the iframe's window; only messages from the parent frame are read.

```js
frame.contentWindow.postMessage({ type: 'packcad:play' }, '*')
frame.contentWindow.postMessage({ type: 'packcad:seek', step: 3 }, '*')        // index, id, 'final', 'setup'
frame.contentWindow.postMessage({ type: 'packcad:load', url: 'other.packcad.json', step: 'setup', autoplay: true }, '*')
```

Also `packcad:pause`, `packcad:fit`, `packcad:layout` (`{ layout: '2d' }`),
`packcad:background` (`{ color: '#000000' }`) and `packcad:theme` (`{ theme: 'dark' }`). A host
that follows a light/dark toggle sends `packcad:theme` and `packcad:background` together, so the
frame changes without reloading.

The viewer posts to its parent:

- `packcad:ready` — `{ name, steps: [{ id, label, angle }], panels }` once a project is drawn:
  built, with its board and printed artwork loaded (or after 4 s, if a texture never arrives).
  Until then the frame may be blank or show bare board, so a host with its own loading state
  can keep the frame hidden until this arrives. With `autoplay`, the project opens on its flat
  sheet and starts folding at this moment.
- `packcad:state` — `{ playing, stepId, stepIndex, progress }` on every stage or play change,
  and at most every 100 ms while playing.
- `packcad:error` — `{ message }` when a project cannot be fetched or read.

`src/viewer/embedProtocol.ts` holds these types and is the source of truth.
