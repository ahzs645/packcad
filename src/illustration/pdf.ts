import {
  clip,
  closePath,
  concatTransformationMatrix,
  drawObject,
  endPath,
  fill,
  fillAndStroke,
  LineCapStyle,
  LineJoinStyle,
  lineTo,
  moveTo,
  PDFDocument,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setDashPattern,
  setFillingColor,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  StandardFonts,
  stroke,
  type PDFFont,
  type PDFImage,
  type PDFName,
  type PDFOperator,
} from "pdf-lib";
import type { MeasureText } from "./instructionPages";
import type { ArtworkHrefs } from "./svg";
import type { Page } from "./shapes";

const POINTS = 72 / 25.4;

const ink = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
};

/** The built-in PDF fonts hold only Western European letters; others print as a question mark. */
export function printable(text: string, font: Pick<PDFFont, "getCharacterSet">): string {
  const known = new Set(font.getCharacterSet());
  return [...text.normalize("NFC")].map((letter) => (known.has(letter.codePointAt(0)!) ? letter : "?")).join("");
}

/** Measures text as both writers set it: Helvetica in a PDF, and Arial, cut to the same widths, elsewhere. */
export async function createTextMeasure(): Promise<MeasureText> {
  const document = await PDFDocument.create();
  const [regular, bold] = [document.embedStandardFont(StandardFonts.Helvetica), document.embedStandardFont(StandardFonts.HelveticaBold)];
  return (text, size, heavy) => {
    const font = heavy ? bold : regular;
    return font.widthOfTextAtSize(printable(text, font), size);
  };
}

async function embedArtwork(document: PDFDocument, href: string | null): Promise<PDFImage | null> {
  const png = href?.startsWith("data:image/png");
  if (!href || (!png && !/^data:image\/jpe?g/.test(href))) return null;
  return png ? document.embedPng(href) : document.embedJpg(href);
}

/** Writes pages as one PDF, every line a line and all the text selectable. */
export async function pagesToPdf(
  pages: readonly Page[],
  artwork: ArtworkHrefs = { front: null, back: null },
  title?: string,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  if (title) document.setTitle(title);
  document.setCreator("PackCAD");
  const fonts = {
    regular: document.embedStandardFont(StandardFonts.Helvetica),
    bold: document.embedStandardFont(StandardFonts.HelveticaBold),
  };
  const images = {
    front: await embedArtwork(document, artwork.front),
    back: await embedArtwork(document, artwork.back),
  };
  for (const page of pages) {
    const sheet = document.addPage([page.width * POINTS, page.height * POINTS]);
    const names = new Map<PDFImage, PDFName>();
    const path = (points: ReadonlyArray<readonly [number, number]>): PDFOperator[] =>
      points.map(([x, y], index) => (index === 0 ? moveTo(x, y) : lineTo(x, y)));
    // From here on: millimetres, y down.
    const start = [pushGraphicsState(), concatTransformationMatrix(POINTS, 0, 0, -POINTS, 0, page.height * POINTS)];
    sheet.pushOperators(...start, setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round));
    for (const shape of page.shapes) {
      switch (shape.kind) {
        case "polygon":
          sheet.pushOperators(
            setFillingColor(ink(shape.fill)),
            ...(shape.stroke ? [setStrokingColor(ink(shape.stroke)), setLineWidth(shape.width ?? 0.2), setDashPattern([], 0)] : []),
            ...path(shape.points),
            closePath(),
            shape.stroke ? fillAndStroke() : fill(),
          );
          break;
        case "line":
          sheet.pushOperators(
            setStrokingColor(ink(shape.stroke)),
            setLineWidth(shape.width),
            setDashPattern(shape.dash ?? [], 0),
            ...path(shape.points),
            stroke(),
          );
          break;
        case "image": {
          const image = images[shape.side];
          if (!image) break;
          if (!names.has(image)) names.set(image, sheet.node.newXObject("Artwork", image.ref));
          sheet.pushOperators(
            pushGraphicsState(),
            ...(shape.clip ? [...path(shape.clip), closePath(), clip(), endPath()] : []),
            concatTransformationMatrix(...shape.matrix),
            // PDF stands an image on its bottom edge.
            concatTransformationMatrix(1, 0, 0, -1, 0, 1),
            drawObject(names.get(image)!),
            popGraphicsState(),
          );
          break;
        }
        case "circle":
        case "text": {
          sheet.pushOperators(popGraphicsState());
          const at = { x: shape.at[0] * POINTS, y: (page.height - shape.at[1]) * POINTS };
          if (shape.kind === "circle") sheet.drawCircle({ ...at, size: shape.radius * POINTS, color: ink(shape.fill) });
          else {
            const font = shape.bold ? fonts.bold : fonts.regular;
            const text = printable(shape.text, font);
            const size = shape.size * POINTS;
            const width = font.widthOfTextAtSize(text, size);
            const back = shape.align === "right" ? width : shape.align === "center" ? width / 2 : 0;
            sheet.drawText(text, { x: at.x - back, y: at.y, size, font, color: ink(shape.fill) });
            if (shape.href) {
              const x = at.x - back;
              sheet.node.addAnnot(document.context.register(document.context.obj({
                Type: "Annot", Subtype: "Link", Border: [0, 0, 0],
                Rect: [x, at.y - size * 0.3, x + width, at.y + size],
                A: { Type: "Action", S: "URI", URI: PDFString.of(encodeURI(decodeURI(shape.href))) },
              })));
            }
          }
          sheet.pushOperators(...start, setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round));
          break;
        }
      }
    }
    sheet.pushOperators(popGraphicsState());
  }
  return document.save();
}
