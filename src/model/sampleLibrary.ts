import {
  createCurvedBoxProject,
  createMailerBoxProject,
  createMilkCartonProject,
  createPillowBoxProject,
  createPaperNetProject,
  createSideLoadVhsProject,
  createBetamaxSlipcoverProject,
  createCanadaPostMailboxProject,
  createCardDeckBoxProject,
  createVhsSlipcoverProject,
  paperNetSamples,
} from "@packcad/fold-solver";
import { importPackCadProject, type PackagingProject } from "@packcad/format";
import jjaemuCar from "../../packages/fold-solver/src/fixtures/jjaemu-paper-car.packcad.json?raw";

export type PackCadSampleCategory = "packaging" | "paper-solids" | "glue-stick" | "multi-piece";

export type PackCadSampleDefinition = {
  id: string;
  name: string;
  category: PackCadSampleCategory;
  source: string;
  description: string;
  details: string;
  printProject?: string;
};

export const packCadSampleLibrary: readonly PackCadSampleDefinition[] = [
  {
    id: "live-mailer-box",
    name: "Live Mailer Box",
    category: "packaging",
    source: "PackCAD Mockup v1.3.31",
    description: "The artwork, E-flute stock, thickness, and five folding keyframes from the live PackCAD example.",
    details: "19 panels · 5 keyframes · exterior + interior artwork",
  },
  {
    id: "milk-carton",
    name: "Milk Carton",
    category: "packaging",
    source: "PackCAD Mockup v1.3.4",
    description: "The imported milk-carton dieline with five authored folding stages and seam-closure checks.",
    details: "25 panels · 5 keyframes · gable closure",
  },
  {
    id: "curved-box",
    name: "Curved Box",
    category: "packaging",
    source: "PackCAD Mockup v1.3.0",
    description: "A curved-panel package used to verify that assembly checks preserve sampled curved boundaries.",
    details: "80 panels · 4 keyframes · 76 curved edges",
  },
  {
    id: "pillow-box",
    name: "Pillow Box",
    category: "packaging",
    source: "PackCAD Mockup v1.3.0",
    description: "The source non-rigid pillow simulation, including its staged open-shell branch and bowed end.",
    details: "67 panels · 2 non-rigid keyframes · 88 curved edges",
  },
  {
    id: "side-load-vhs",
    name: "Side-load VHS Slipcover",
    category: "packaging",
    source: "TaperCraft public template vector trace",
    description: "A side-loading VHS sleeve with the traced public cut contour, printable glue zones, and a solved four-stage folding animation.",
    details: "11 panels · 2 glue flaps · 4 solved keyframes",
  },
  {
    id: "vhs-slipcover",
    name: "VHS Slipcover",
    category: "packaging",
    source: "TaperCraft production Tabloid/A3 template",
    description: "The production top-loading VHS cut geometry with two spine panels, a folding tuck closure, and the single side-seam glue flap.",
    details: "9 panels · 1 glue flap · 5 keyframes",
  },
  {
    id: "betamax-slipcover",
    name: "Betamax Slipcover",
    category: "packaging",
    source: "TaperCraft public Letter/A4 template",
    description: "The traced Betamax sleeve contour with its rounded closure, glue flaps, and editable folding stages.",
    details: "7 panels · 2 glue flaps · 3 keyframes",
  },
  {
    id: "card-deck-box",
    name: "Playing Card Tuck Box",
    category: "packaging",
    source: "TaperCraft Card Box production template",
    description: "The playing-card tuck carton traced from the downloaded generator, including its thumb notch, dust flaps, locking closures, and side-seam glue tab.",
    details: "13 panels · 1 glue flap · 8 keyframes",
  },
  {
    id: "canada-post-mailbox",
    name: "Canada Post Mailbox",
    category: "packaging",
    source: "SketchUp model and its printed cut sheet",
    description: "A street mailbox at 1:13, with a sloped roof and a floor that locks with a tongue and notch. Every step has its own words and viewpoint for the printed instructions.",
    details: "14 panels · 4 glue tabs · 3 chapters",
    printProject: "examples/canada-post-mailbox.packcad.pdf",
  },
  {
    id: "jjaemu-paper-car",
    name: "Jjaemu Paper Car",
    category: "multi-piece",
    source: "Adapted from the Jjaemu paper-car sheet",
    description: "Fold the body strip, nose, rump and wheels, then attach each cutout at its matching mark.",
    details: "7 pieces · 5 chapters · 6 connections",
    printProject: "examples/jjaemu-paper-car.packcad.pdf",
  },
  ...paperNetSamples.map(({ id, name, category, panelCount, tabCount }) => ({
    id,
    name,
    category,
    source: "PackCAD original net",
    description: tabCount ? "Pre-fold the tabs, coat them lightly with a glue stick, and press each tab inside its matching panel." : category === "packaging"
      ? "A shallow open tray. Tape the four corners after folding."
      : "A printable cut-and-score net with an editable folding animation. Tape the cut seams to assemble.",
    details: tabCount ? `${tabCount} glue tabs · 3 keyframes` : `${panelCount} panels · 1 keyframe`,
  })),
];

export function createPackCadSampleProject(sampleId: string): PackagingProject {
  switch (sampleId) {
    case "jjaemu-paper-car":
      return importPackCadProject(jjaemuCar);
    case "canada-post-mailbox":
      return createCanadaPostMailboxProject();
    case "live-mailer-box":
      return createMailerBoxProject();
    case "milk-carton":
      return createMilkCartonProject();
    case "curved-box":
      return createCurvedBoxProject();
    case "pillow-box":
      return createPillowBoxProject();
    case "side-load-vhs":
      return createSideLoadVhsProject();
    case "vhs-slipcover":
      return createVhsSlipcoverProject();
    case "betamax-slipcover":
      return createBetamaxSlipcoverProject();
    case "card-deck-box":
      return createCardDeckBoxProject();
    default:
      if (paperNetSamples.some((sample) => sample.id === sampleId)) {
        return createPaperNetProject(sampleId);
      }
      throw new Error(`Unknown PackCAD sample: ${sampleId}`);
  }
}
