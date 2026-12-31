import { planDieline, type StrokeRoles } from "@packcad/format";

self.onmessage = ({ data }: MessageEvent<{ name: string; text: string; roles: StrokeRoles }>) => {
  try {
    self.postMessage({ plan: planDieline(data.name, data.text, data.roles) });
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : String(cause) });
  }
};
