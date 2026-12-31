import { packCadProjectToProject, type PackCadProjectFile, type PackagingProject } from "@packcad/format";
import sourceFixture from "./fixtures/mailerBox.packcad.json";

// Only this fixture is needed to start a new editor.
export function createMailerBoxProject(): PackagingProject {
  return packCadProjectToProject(sourceFixture as PackCadProjectFile);
}
