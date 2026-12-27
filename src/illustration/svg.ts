import type { Page, Shape } from "./shapes";

export type ArtworkHrefs = { front: string | null; back: string | null };

const n = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
const m = (value: number): string => String(Math.round(value * 1e6) / 1e6 || 0);
const escape = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const path = (points: ReadonlyArray<readonly [number, number]>, close: boolean): string =>
  `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${close ? "Z" : ""}`;

/** Writes a page as an SVG at its real size in millimetres. Marks of one kind share a named group. */
export function pageToSvg(page: Page, artwork: ArtworkHrefs = { front: null, back: null }, title?: string): string {
  const definitions: string[] = [];
  const used = new Set<"front" | "back">();
  let clips = 0;
  const mark = (shape: Shape): string => {
    switch (shape.kind) {
      case "polygon":
        return `<path d="${path(shape.points, true)}" fill="${shape.fill}"${
          shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${n(shape.width ?? 0.2)}" stroke-linejoin="round"` : ""}/>`;
      case "line":
        return `<path d="${path(shape.points, false)}" stroke="${shape.stroke}" stroke-width="${n(shape.width)}"${
          shape.dash ? ` stroke-dasharray="${shape.dash.map(n).join(" ")}"` : ""}/>`;
      case "circle":
        return `<circle cx="${n(shape.at[0])}" cy="${n(shape.at[1])}" r="${n(shape.radius)}" fill="${shape.fill}"/>`;
      case "text": {
        const text = `<text x="${n(shape.at[0])}" y="${n(shape.at[1])}" font-size="${n(shape.size)}"${shape.bold ? ' font-weight="700"' : ""}${
          shape.align && shape.align !== "left" ? ` text-anchor="${shape.align === "center" ? "middle" : "end"}"` : ""} fill="${shape.fill}">${escape(shape.text)}</text>`;
        return shape.href ? `<a href="${escape(shape.href)}">${text}</a>` : text;
      }
      case "image": {
        if (!artwork[shape.side]) return "";
        used.add(shape.side);
        const image = `<use href="#artwork-${shape.side}" transform="matrix(${shape.matrix.map(m).join(" ")})"/>`;
        if (!shape.clip) return image;
        clips += 1;
        definitions.push(`<clipPath id="panel-${clips}"><path d="${path(shape.clip, true)}"/></clipPath>`);
        return `<g clip-path="url(#panel-${clips})">${image}</g>`;
      }
    }
  };
  const body: string[] = [];
  let open: string | null = null;
  for (const shape of page.shapes) {
    const group = shape.group ?? "page";
    if (group !== open) {
      if (open !== null) body.push("</g>");
      body.push(`<g data-part="${group}"${/^(outline|fold|score|cut)s$/.test(group)
        ? ' fill="none" stroke-linecap="round" stroke-linejoin="round"' : ""}>`);
      open = group;
    }
    body.push(mark(shape));
  }
  if (open !== null) body.push("</g>");
  // The image is scaled to a unit square, so each panel only has to say where that square goes.
  const images = [...used].map((side) =>
    `<image id="artwork-${side}" width="1" height="1" preserveAspectRatio="none" href="${escape(artwork[side]!)}"/>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(page.width)}mm" height="${n(page.height)}mm" viewBox="0 0 ${n(page.width)} ${n(page.height)}" font-family="Helvetica, Arial, sans-serif">`,
    title ? `<title>${escape(title)}</title>` : "",
    `<defs>${images.join("")}${definitions.join("")}</defs>`,
    ...body,
    "</svg>",
  ].filter(Boolean).join("\n");
}
