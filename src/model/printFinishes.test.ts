import { createMailerBoxProject } from "@packcad/fold-solver/mailer";
import { checkFinishes, type PrintFinish } from "@packcad/format";
import { describe, expect, it } from "vitest";
import { createProjectEditor } from "../persistence/projectDocuments";
import { artworkImageSources, flipArtwork, replaceArtwork } from "./artworkPlacement";
import { projectFromFileText, projectFromUnknown } from "./projectImport";

const foil: PrintFinish = { id: "1", type: "foil", area: "dark", tint: "#deaa55", strength: .6, enabled: true };
const mask: PrintFinish = {
  id: "2", type: "spot-uv", area: "mask", maskDataUrl: "data:image/png;base64,YWJj",
  maskName: "logo.png", strength: 1, inverted: true, enabled: true,
};

describe("artwork and finishes", () => {
  it("swaps both sides and finish stacks without duplicating the embedded artwork", () => {
    const editor = createProjectEditor(createMailerBoxProject());
    const before = artworkImageSources(editor.content);
    const bytes = JSON.stringify(editor.content).length;
    editor.execute("artwork.setFinishes", { side: "front", layers: [foil, mask] });
    editor.execute("artwork.setFinishes", { side: "back", layers: [{ ...foil, enabled: false }] });
    const finishes = editor.content.artwork.finishes!;
    editor.execute("artwork.flip", {});
    const flipped = JSON.stringify(editor.content);
    expect(flipped.length - bytes).toBeLessThan(1024);
    const restored = projectFromFileText(flipped);
    expect(artworkImageSources(restored)).toEqual({
      front: before.back, frontName: before.backName, back: before.front, backName: before.frontName,
    });
    expect(restored.artwork.finishes).toEqual({ front: finishes.back, back: finishes.front });
    editor.undo();
    expect(editor.content.artwork.finishes).toEqual(finishes);
    expect(artworkImageSources(editor.content)).toEqual(before);
    editor.redo();
    expect(editor.content.artwork.finishes).toEqual(restored.artwork.finishes);
    editor.dispose();
  });

  it("updates one side without replacing the original print on the other side", () => {
    const project = createMailerBoxProject();
    const source = artworkImageSources(project);
    const image = "data:image/png;base64,YWJj";
    const changed = replaceArtwork(project, "front", image, "front.png");
    expect(artworkImageSources(changed)).toEqual({ ...source, front: image, frontName: "front.png" });
    const flipped = flipArtwork(changed);
    expect(artworkImageSources(flipped).front).toBe(source.back);
    expect(artworkImageSources(flipped).back).toBe(image);
    expect(artworkImageSources(flipArtwork(flipped))).toEqual(artworkImageSources(changed));
    expect(artworkImageSources(replaceArtwork(changed, "front", null, null))).toEqual(source);
    expect(project.artwork.imageDataUrl).toBeFalsy();
  });

  it("preserves a legacy single override on both sides until one is edited", () => {
    const project = createMailerBoxProject();
    project.artwork.imageDataUrl = "data:image/png;base64,YWJj";
    project.artwork.imageName = "legacy.png";
    expect(artworkImageSources(flipArtwork(project)).backName).toBe("legacy.png");
    const next = replaceArtwork(project, "front", "data:image/png;base64,ZA==", "next.png");
    expect(artworkImageSources(next)).toMatchObject({ frontName: "next.png", backName: "legacy.png" });
  });

  it("rejects invalid or unembedded masks and oversized stacks on both command and file input", () => {
    const project = createMailerBoxProject();
    const editor = createProjectEditor(project);
    for (const layers of [
      [foil, foil], [{ ...foil, strength: 2 }], [{ ...foil, tint: "#123" }],
      [{ ...mask, maskDataUrl: "https://example.invalid/mask.png" }],
      [{ ...mask, maskDataUrl: "data:image/svg+xml;base64,YWJj" }],
      Array.from({ length: 9 }, (_, i) => ({ ...foil, id: String(i) })),
    ]) {
      const finishes = { front: layers };
      expect(() => checkFinishes(finishes)).toThrow();
      expect(() => projectFromUnknown({ ...project, artwork: { ...project.artwork, finishes } })).toThrow();
      expect(editor.execute("artwork.setFinishes", { side: "front", layers }).ok).toBe(false);
    }
    expect(editor.canUndo).toBe(false);
    editor.dispose();
  });
});
