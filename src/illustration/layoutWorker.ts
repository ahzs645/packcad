/// <reference lib="webworker" />

import { layoutPages, type LayoutRequest } from "./layoutPages";

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<LayoutRequest>): void => {
  layoutPages(event.data).then(
    (pages) => scope.postMessage({ pages }),
    (error: unknown) => scope.postMessage({ error: error instanceof Error ? error.message : String(error) }),
  );
};
