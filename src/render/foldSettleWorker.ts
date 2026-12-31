/// <reference lib="webworker" />

import {
  serveSteadySolverPlugin,
  type SolveWorkerScope,
  type SteadySolverPlugin,
} from "@atelier/sim";
import { foldNewtonSequence, inspectRigidFold, summarizeFolds } from "@packcad/fold-solver";
import type { FoldModel } from "@packcad/format";
import type {
  CachedFoldSettlement,
  FoldSettlementRequest,
} from "./foldSettlement";
import { settledFoldModel } from "./foldSettlement";

// Status and live settling still run in independent workers with separate
// cancellation. Share the module URL so the browser downloads the solver once.
const plugin: SteadySolverPlugin<
  FoldModel,
  FoldSettlementRequest | "summary",
  CachedFoldSettlement | ReturnType<typeof summarizeFolds>
> = {
  id: "packcad.fold-settlement.worker",
  backend: "cpu",
  prepare: async (model) => ({
    solve: async (request) => {
      if (request === "summary") return summarizeFolds(model);
      const { foldStepIndex, foldAngle } = request;
      if (model.assembly) {
        const { positions, maxEdgeError, maxAngleErrorDeg, isSolved } = inspectRigidFold(model, foldStepIndex, foldAngle);
        return { positions, maxEdgeError, maxAngleErrorDeg, converged: isSolved };
      }
      const activeKeyframeIndex = foldStepIndex - 1;
      const solve = foldNewtonSequence(
        settledFoldModel(model, foldStepIndex, foldAngle),
        { uptoKeyframe: activeKeyframeIndex },
      );
      return {
        positions: solve.positions,
        maxEdgeError: solve.maxEdgeError,
        maxAngleErrorDeg: solve.maxAngleErrorDeg,
        converged: solve.isSolved,
      };
    },
    dispose: () => undefined,
  }),
};

serveSteadySolverPlugin(self as unknown as SolveWorkerScope, plugin);
