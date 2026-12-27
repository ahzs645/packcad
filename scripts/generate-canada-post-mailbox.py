#!/usr/bin/env python3
"""Build the Canada Post Mailbox sample from its SketchUp model.

    python3 scripts/generate-canada-post-mailbox.py Mail_Box_Canada_Post.skp

A SketchUp 2021+ file is a short header followed by a zip. `model.dat` in it is nested
tag/length/value records (u16 tag, u32 length, little endian), and the materials are plain image
files. This model is a closed box of eight corners whose texture is the whole printed cut sheet, so
the file holds both halves of a PackCAD project:

- the solid gives the walls and roof their exact sizes;
- the sheet gives the glue tabs, the notched floor and its locking tongue, and the print.

The walls take the solid's sizes and each panel's print is moved to fit, so the folded package is
the SketchUp solid, at 1:13. Needs Pillow and numpy.
"""

import base64
import io
import json
import struct
import sys
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "packages/fold-solver/src/fixtures/canadaPostMailbox.packcad.json"
MODEL_SCALE = 13  # Fits Letter and A4 with a margin any printer can hold.
PRINT_DPMM = 10  # 254 dpi; the source sheet has about 150 at this size.
BLEED_MM = 1.0
CUT_LINE_PX = 2.8  # Reach of the sheet's own black cut line into the print.


# --- The SketchUp solid -------------------------------------------------------------------------

def records(data):
    offset = 0
    while offset < len(data):
        tag, size = struct.unpack_from("<HI", data, offset)
        yield tag, data[offset + 6:offset + 6 + size]
        offset += 6 + size


def child(data, *path):
    for tag in path:
        data = next(value for key, value in records(data) if key == tag)
    return data


def read_skp(path):
    raw = path.read_bytes()
    archive = zipfile.ZipFile(io.BytesIO(raw[raw.index(b"PK\x03\x04"):]))
    vertices = child(archive.read("model.dat"), 0x01F4, 0x01F6, 0x1388, 0x1389)
    corners = [struct.unpack("<3d", child(vertex, 0x09C5)) for _, vertex in records(vertices)]
    image = next(name for name in archive.namelist() if name.startswith("materials/") and name.endswith(".jpg"))
    return corners, Image.open(io.BytesIO(archive.read(image))).convert("RGB")


corners, sheet = read_skp(Path(sys.argv[1]))
inches = 25.4 / MODEL_SCALE
xs, ys = sorted({round(c[0], 6) for c in corners}), sorted({round(c[1], 6) for c in corners})
assert len(corners) == 8 and len(xs) == 2 and len(ys) == 2, "expected the eight-corner mailbox"
W = (xs[1] - xs[0]) * inches
D = (ys[1] - ys[0]) * inches
FRONT = max(c[2] for c in corners if abs(c[1] - ys[0]) < 1e-6) * inches
BACK = max(c[2] for c in corners if abs(c[1] - ys[1]) < 1e-6) * inches
ROOF = float(np.hypot(D, FRONT - BACK))
ROOF_ANGLE = float(np.degrees(np.arctan2(FRONT - BACK, D)))

# --- The printed sheet --------------------------------------------------------------------------
# Line centres measured on the 1243 x 1185 px texture, y down.

assert sheet.size == (1243, 1185), "the sheet measurements below are for the 1243 x 1185 px texture"
FOLD_X = [125.5, 372.17, 644.0, 890.83, 1161.5]  # left wall | front | right wall | back | tab
FLOOR_Y, FRONT_Y, BACK_Y, ROOF_Y = 990.45, 331.5, 422.17, 70.17
PX = W / (FOLD_X[2] - FOLD_X[1])

x0 = 0.0
x1 = x0 + D
x2 = x1 + W
x3 = x2 + D
x4 = x3 + W
slope = np.array([D, FRONT - BACK]) / ROOF
normal = np.array([-slope[1], slope[0]])


def px(*values):
    return [value * PX for value in values]


def roof_tab(corner, along, out, inset_low, inset_high):
    """The free edge of a wall's roof tab; `corner` is the wall's low (back) corner."""
    low = np.array(corner)
    return [tuple(low + along * (ROOF - px(inset_high)[0]) + out * px(49.4)[0]),
            tuple(low + along * px(inset_low)[0] + out * px(49.4)[0])]


points, index = [], {}


def vertex(point):
    key = (round(float(point[0]), 6), round(float(point[1]), 6))
    if key not in index:
        index[key] = len(points)
        points.append(list(key))
    return index[key]


faces = {}


def face(name, loop):
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(loop, loop[1:] + loop[:1]))
    faces[name] = [vertex(p) for p in (loop if area > 0 else loop[::-1])]


# Tabs and floor flaps start a little in from each corner, as on the sheet, so nothing binds there.
relief_roof, relief_tab, relief_flap = px(5.4, 7, 6.2)
tab = px(50)[0]
mirror = np.array([-1, 1])
left_low, left_high = np.array((x0, BACK)), np.array((x1, FRONT)) - slope * relief_tab
right_low, right_high = np.array((x3, BACK)), np.array((x2, FRONT)) - slope * mirror * relief_tab
roof_top = FRONT + ROOF

face("Front", [(x1, 0), (x2, 0), (x2, FRONT), (x1, FRONT)])
face("Left wall", [(x0, 0), (x0 + relief_flap, 0), (x1 - relief_flap, 0), (x1, 0), (x1, FRONT), left_high, left_low])
face("Right wall", [(x2, 0), (x2 + relief_flap, 0), (x3 - relief_flap, 0), (x3, 0), right_low, right_high, (x2, FRONT)])
face("Back", [(x3, 0), (x4, 0), (x4, BACK), (x3, BACK)])
face("Side tab", [(x4, 0), (x4 + tab, tab), (x4 + tab, BACK - tab), (x4, BACK)])
face("Roof", [(x1, FRONT), (x2, FRONT), (x2, roof_top), (x2 - relief_roof, roof_top),
              (x1 + relief_roof, roof_top), (x1, roof_top)])
face("Roof rear tab", [(x1 + relief_roof, roof_top), (x2 - relief_roof, roof_top),
                       (x2 - px(12.5)[0], roof_top + tab), (x1 + px(12.5)[0], roof_top + tab)])
face("Left roof tab", [left_low, left_high, *roof_tab(left_low, slope, normal, 12.9, 13.4)])
face("Right roof tab", [right_low, right_high, *roof_tab(right_low, slope * mirror, normal * mirror, 12.9, 13.4)])
for name, a, b in (("Left floor flap", x0, x1), ("Right floor flap", x2, x3)):
    face(name, [(a + relief_flap, 0), (b - relief_flap, 0),
                (b - px(12.5)[0], -px(50.4)[0]), (a + px(12.5)[0], -px(50.4)[0])])
notch_a, notch_b = x1 + W / 2 - px(60.5)[0], x1 + W / 2 + px(60.5)[0]
floor, notch = -px(174.05)[0], -px(124.05)[0]
face("Notched floor", [(x1, 0), (x2, 0), (x2 - px(6.8)[0], floor), (notch_b, floor), (notch_b, notch),
                       (notch_a, notch), (notch_a, floor), (x1 + px(6.8)[0], floor)])
root = -px(129.6)[0]
face("Locking floor", [(x3, 0), (x4, 0), (x4 - px(75.3)[0], root), (x3 + px(75.3)[0], root)])
face("Tongue", [(x3 + px(75.3)[0], root), (x4 - px(75.3)[0], root),
                (x4 - px(85.8)[0], floor), (x3 + px(85.8)[0], floor)])
names = list(faces)
points = np.array(points)
low, high = points.min(axis=0), points.max(axis=0)
points = points - low
size = high - low

# --- Edges --------------------------------------------------------------------------------------

edges, edge_at, face_edges, orientation, edge_faces = [], {}, [], [], []
for face_index, loop in enumerate(faces.values()):
    row, flags = [], []
    for a, b in zip(loop, loop[1:] + loop[:1]):
        key = (min(a, b), max(a, b))
        if key not in edge_at:
            edge_at[key] = len(edges)
            edges.append([a, b])
            edge_faces.append([])
        row.append(edge_at[key])
        flags.append(edges[edge_at[key]][0] == a)
        edge_faces[edge_at[key]].append(face_index)
    face_edges.append(row)
    orientation.append(flags)


def hinge(a, b):
    shared = set(face_edges[names.index(a)]) & set(face_edges[names.index(b)])
    assert len(shared) == 1, f"{a} / {b}"
    return shared.pop()


# The tongue has no score on the sheet: the card bends there as it is tucked in.
SOFT_BEND = hinge("Locking floor", "Tongue")
assignment = ["B" if len(f) == 1 else "F" if e == SOFT_BEND else "M" for e, f in enumerate(edge_faces)]

# --- The print ----------------------------------------------------------------------------------


def panel_map(source_x, source_y, target_x, target_y):
    """Sheet millimetres (y up, before the bounds shift) to texture pixels, one axis at a time."""
    ax = (source_x[1] - source_x[0]) / (target_x[1] - target_x[0])
    ay = (source_y[1] - source_y[0]) / (target_y[1] - target_y[0])
    return lambda x, y: (source_x[0] + (x - target_x[0]) * ax, source_y[0] + (y - target_y[0]) * ay)


walls = {
    "Left wall": panel_map(FOLD_X[0:2], (FLOOR_Y, FRONT_Y), (x0, x1), (0, FRONT)),
    "Front": panel_map(FOLD_X[1:3], (FLOOR_Y, FRONT_Y), (x1, x2), (0, FRONT)),
    "Right wall": panel_map(FOLD_X[2:4], (FLOOR_Y, FRONT_Y), (x2, x3), (0, FRONT)),
    "Back": panel_map(FOLD_X[3:5], (FLOOR_Y, BACK_Y), (x3, x4), (0, BACK)),
    "Roof": panel_map(FOLD_X[1:3], (FRONT_Y, ROOF_Y), (x1, x2), (FRONT, FRONT + ROOF)),
}
tab_maps = {
    "Side tab": lambda x, y: (FOLD_X[4] + (x - x4) / PX, walls["Back"](x, y)[1]),
    "Roof rear tab": lambda x, y: (walls["Roof"](x, y)[0], ROOF_Y - (y - FRONT - ROOF) / PX),
    "Left roof tab": walls["Left wall"],
    "Right roof tab": walls["Right wall"],
}
printed = {**walls, **tab_maps}

width, height = (int(round(v * PRINT_DPMM)) for v in size)
col, row = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
mm_x, mm_y = col / PRINT_DPMM + low[0], high[1] - row / PRINT_DPMM
best = np.full((height, width), -np.inf)
source_x, source_y = np.zeros_like(best), np.zeros_like(best)
for name, to_px in printed.items():
    loop = [points[v] + low for v in faces[name]]
    keep_x, keep_y = mm_x.copy(), mm_y.copy()
    inside = np.full(best.shape, np.inf)
    cuts = []
    for edge_index, (a, b) in zip(face_edges[names.index(name)], zip(loop, loop[1:] + loop[:1])):
        direction = (b - a) / np.linalg.norm(b - a)
        inward = np.array([-direction[1], direction[0]])
        inside = np.minimum(inside, (mm_x - a[0]) * inward[0] + (mm_y - a[1]) * inward[1])
        # Up to a fold the print is clean. Everywhere else hold the last clean colour, which removes
        # the sheet's black outline and gives the cut some bleed.
        neighbours = [names[f] for f in edge_faces[edge_index] if names[f] != name]
        cuts.append((a, inward, 0 if neighbours and neighbours[0] in printed else CUT_LINE_PX * PX))
    # Two cuts can meet at a sharp corner, where moving off one moves onto the other: repeat.
    near = inside > -BLEED_MM
    qx, qy = keep_x[near], keep_y[near]
    for _ in range(40):
        for a, inward, margin in cuts:
            short = np.maximum(0, margin - ((qx - a[0]) * inward[0] + (qy - a[1]) * inward[1]))
            qx, qy = qx + short * inward[0], qy + short * inward[1]
    keep_x[near], keep_y[near] = qx, qy
    take = (inside > best) & (inside > -BLEED_MM)
    u, v = to_px(keep_x, keep_y)
    source_x[take], source_y[take], best[take] = u[take], v[take], inside[take]

texture = np.asarray(sheet).astype(float)
fx, fy = np.clip(source_x - 0.5, 0, 1241.999), np.clip(source_y - 0.5, 0, 1183.999)
ix, iy = fx.astype(int), fy.astype(int)
tx, ty = (fx - ix)[..., None], (fy - iy)[..., None]
art = ((texture[iy, ix] * (1 - tx) + texture[iy, ix + 1] * tx) * (1 - ty)
       + (texture[iy + 1, ix] * (1 - tx) + texture[iy + 1, ix + 1] * tx) * ty)
art[~np.isfinite(best)] = 255
blank = np.zeros(best.shape, bool)
for name in names:
    if name in printed:
        continue
    loop = [points[v] + low for v in faces[name]]
    inside = np.zeros(best.shape, bool)
    for a, b in zip(loop, loop[1:] + loop[:1]):
        crosses = (a[1] > mm_y) != (b[1] > mm_y)
        with np.errstate(divide="ignore", invalid="ignore"):
            inside ^= crosses & (mm_x < (b[0] - a[0]) * (mm_y - a[1]) / (b[1] - a[1]) + a[0])
    blank |= inside
art[blank] = 255
encoded = io.BytesIO()
Image.fromarray(np.clip(art + 0.5, 0, 255).astype(np.uint8)).save(encoded, "JPEG", quality=88, optimize=True)
artwork = "data:image/jpeg;base64," + base64.b64encode(encoded.getvalue()).decode()

# --- The folding, with the words for each step --------------------------------------------------


def uuid(kind, number):
    return f"{kind:08d}-0000-4000-8000-{number:012d}"


vertex_ids = [uuid(71, i) for i in range(len(points))]
face_ids = [uuid(72, i) for i in range(len(names))]
ROOF_FOLD = 90 + ROOF_ANGLE
REAR_FOLD = 90 - ROOF_ANGLE
HINGES = {
    "left": hinge("Front", "Left wall"), "right": hinge("Front", "Right wall"),
    "back": hinge("Right wall", "Back"), "side tab": hinge("Back", "Side tab"),
    "roof": hinge("Front", "Roof"), "rear tab": hinge("Roof", "Roof rear tab"),
    "left tab": hinge("Left wall", "Left roof tab"), "right tab": hinge("Right wall", "Right roof tab"),
    "left flap": hinge("Left wall", "Left floor flap"), "right flap": hinge("Right wall", "Right floor flap"),
    "notched": hinge("Front", "Notched floor"), "locking": hinge("Back", "Locking floor"), "tongue": SOFT_BEND,
}

operations = []


def fold(name, chapter, angles, instruction, glue=()):
    operations.append({
        "id": uuid(73, len(operations) + 2),
        "type": "OPERATION_ORIGAMI_SIMULATION",
        "name": name,
        "enabled": True,
        "chapter": chapter,
        "foldingEdgeGroups": [{
            "edgeIDs": [f"{vertex_ids[edges[HINGES[key]][0]]}-{vertex_ids[edges[HINGES[key]][1]]}"],
            "targetAngleDegrees": round(angle, 6),
            "enabled": True,
        } for key, angle in angles.items()],
        "fixedVertexIDs": [],
        "fixedFaceIDs": [face_ids[0]],
        "glueFaceIDs": [face_ids[names.index(g)] for g in glue],
        "enforcePriorConstraints": True,
        "instruction": instruction,
    })


COMBINE = {"combine": True}
fold("Crease every fold", "Body",
     {"left": 30, "right": 30, "back": 30, "side tab": 45, "roof": 25, "rear tab": 45, "left tab": 45,
      "right tab": 45, "left flap": 25, "right flap": 25, "notched": 7, "locking": 7},
     {"text": "Fold every scored line away from the print, then open it out again part way. "
              "Leave the tongue on the last floor flap flat.",
      "view": {"azimuth": 24, "elevation": 22}, "pose": 1})
fold("Wrap the side and back", "Body", {"right": 90, "back": 90, "side tab": 90, "left": 45},
     {"text": "Bring the right wall and the back round behind the front. Turn the long tab in.",
      "view": {"azimuth": 150, "elevation": 32}, "pose": 0.35})
fold("Glue the left wall", "Body", {"left": 90},
     {"text": "Glue the long tab and close the left wall over it. Hold the corner until it sets.",
      "view": {"azimuth": 205, "elevation": 26}, "pose": 0.25}, ["Side tab"])
fold("Turn in the roof tabs", "Roof", {"left tab": 108, "right tab": 108, "rear tab": 95},
     {"title": "Close the roof",
      "text": "Turn in both side tabs and glue all three. Lower the roof, slide its rear tab down "
              "inside the back, and press the tabs home through the open floor.",
      "view": {"azimuth": 145, "elevation": 30}, "pose": 1}, ["Left roof tab", "Right roof tab", "Roof rear tab"])
fold("Lower the roof", "Roof", {"roof": ROOF_FOLD}, COMBINE,
     ["Left roof tab", "Right roof tab", "Roof rear tab"])
fold("Press the tabs home", "Roof",
     {"rear tab": REAR_FOLD, "left tab": 90, "right tab": 90}, COMBINE,
     ["Left roof tab", "Right roof tab", "Roof rear tab"])
fold("Fold in the side flaps", "Floor", {"left flap": 90, "right flap": 90},
     {"title": "Fold the floor",
      "text": "Turn the box over. Fold in the two short flaps, then the notched flap on top of them.",
      "view": {"azimuth": 28, "elevation": -44}, "pose": 1, "closeUp": True})
fold("Fold the notched flap", "Floor", {"notched": 90}, COMBINE)
fold("Bring the last flap over", "Floor", {"locking": 60, "tongue": 125},
     {"title": "Lock the floor",
      "text": "Bring the last flap over, bend its tongue, and tuck it through the notch. It needs no glue.",
      "view": {"azimuth": 28, "elevation": -44}, "pose": 0.55, "closeUp": True})
fold("Push the tongue through the notch", "Floor", {"locking": 90}, COMBINE)
# The locking flap is listed again because a stage is timed by its largest angle, and here only
# the tongue moves, back to flat.
fold("Let the tongue spring flat", "Floor", {"locking": 90, "tongue": 0}, COMBINE)

MARGIN = 5
page = size + 2 * MARGIN
COLORS = {"B": "#222222", "M": "#9b4428", "F": "#8a8f94"}
lines = []
for (a, b), kind in zip(edges, assignment):
    (ax, ay), (bx, by) = points[a], points[b]
    dash = "" if kind == "B" else ' stroke-dasharray="2 1"'
    lines.append(f'  <line x1="{ax + MARGIN:.4f}" y1="{size[1] - ay + MARGIN:.4f}" '
                 f'x2="{bx + MARGIN:.4f}" y2="{size[1] - by + MARGIN:.4f}" stroke="{COLORS[kind]}"{dash}/>')
svg = "\n".join([
    f'<svg xmlns="http://www.w3.org/2000/svg" width="{page[0]:.4f}mm" height="{page[1]:.4f}mm" '
    f'viewBox="0 0 {page[0]:.4f} {page[1]:.4f}" stroke-width="0.28">',
    "  <title>Canada Post Mailbox</title>", *lines, "</svg>"])

inside = {"Side tab", "Roof rear tab", "Left roof tab", "Right roof tab", "Left floor flap", "Right floor flap", "Tongue"}
project = {
    "app_id": "PACKCAD_MOCKUP",
    "app_version": "0.1.0",
    "design": {
        "id": uuid(75, 0),
        "name": "Canada Post Mailbox",
        "units": "mm",
        "operations": [
            {
                "type": "OPERATION_IMPORT_SVG", "id": uuid(73, 0), "name": "Import dieline", "enabled": True,
                "filename": "canada-post-mailbox.svg", "preferredUnits": "mm", "svgString": svg,
                "filters": [{"style": {"key": "stroke", "value": color, "tolerance": 0.01}, "assignment": kind}
                            for kind, color in COLORS.items()],
                "parsedFOLD": {
                    "file_spec": 1.2, "file_creator": "PackCAD", "file_classes": ["singleModel"],
                    "frame_classes": ["creasePattern"], "frame_attributes": ["2D"], "frame_unit": "mm",
                    "vertices_coords": [[round(float(v), 6) for v in p] for p in points],
                    "edges_vertices": edges, "edges_assignment": assignment,
                    "faces_edges": face_edges, "faces_edges_orientation": orientation,
                    "vertices_uv": [[round(float(v), 8) for v in p / size] for p in points],
                },
                "verticesAdded": vertex_ids, "facesAdded": face_ids,
            },
            {
                # Stand the package up: the sheet's up becomes the scene's, with the print facing us.
                "type": "OPERATION_TRANSFORM_3D_ROTATE_AXIS_ANGLE", "id": uuid(73, 1), "name": "Stand upright",
                "enabled": True, "originPositionOrElement": [0, 0, 0], "axisOrientationOrElement": [1, 0, 0],
                "angleDegrees": 90,
            },
            {
                "type": "OPERATION_FOLDING_SETUP", "id": uuid(74, 0), "name": "Folding setup", "enabled": True,
                "fixedFaceID": face_ids[0],
                "instruction": {
                    "title": "Cut and score",
                    "text": "Print at 100% on 160–200 g/m² card. Score the dashed lines with a blunt point, "
                            "then cut along the solid outline and the notch.",
                    # On the sheet's own step this is the view of the finished mailbox.
                    "view": {"azimuth": 32, "elevation": 24},
                },
            },
            *operations,
        ],
        # One cutout: naming it opts the project into exact panel-by-panel folding and chapters.
        "pieceAssembly": {"pieces": [{"name": "Mailbox", "rootFaceID": face_ids[0]}], "connections": []},
        "modifiers": {
            "OPERATION_THICKNESS": {
                "id": uuid(74, 1), "type": "OPERATION_THICKNESS", "enabled": True, "name": "Card",
                "materialType": "MATERIAL_CHIPBOARD", "thickness": 0.22,
                "thicknessOffsetDirection": "THICKNESS_OFFSET_DIRECTION_BACK", "materialRotationDegrees": 0,
                "faceSurfaceLayers": {
                    **{face_ids[i]: -1.0 for i, name in enumerate(names) if name in inside},
                    face_ids[names.index("Locking floor")]: 1.0,
                },
            },
            "OPERATION_ARTWORK": {
                "id": uuid(74, 2), "type": "OPERATION_ARTWORK", "enabled": True, "name": "Mailbox print",
                "uvConvention": "source-atlas", "frontArtwork": artwork,
                "frontArtworkFilename": "canada-post-mailbox.jpg",
            },
        },
    },
}
FIXTURE.write_text(json.dumps(project, indent=1) + "\n")
print(f"{len(names)} panels, {len(edges)} edges, {len(points)} vertices")
print(f"box {W:.3f} x {D:.3f} mm, front {FRONT:.3f}, back {BACK:.3f}, roof {ROOF:.3f} at {ROOF_ANGLE:.3f} deg")
print(f"sheet {size[0]:.1f} x {size[1]:.1f} mm, print {width} x {height} px, {len(artwork) // 1024} KB")
