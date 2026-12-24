// Shared by the Worker, dev gateway and editors. Model IDs are CLI values.
export const levels = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
};

export function validExecution(v) {
  return v === undefined || (!!v && typeof v === "object" && !Array.isArray(v)
    && (v.agent === "codex" || v.agent === "claude")
    && Object.keys(v).every(k => ["agent", "model", "effort"].includes(k))
    && (v.model === undefined || (typeof v.model === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/+\[\]-]{0,127}$/.test(v.model)))
    && (v.effort === undefined || levels[v.agent].includes(v.effort)));
}

// Old agents ignore unknown arguments on "dispatch". Use a distinct op so
// that an explicit selection can never silently fall back to their default.
export const upstreamOp = (op, args) =>
  op === "dispatch" && args.execution ? "dispatch_configured" : op;

// Public dispatch can relay Codex to the Mac. Private agents run Claude only.
export function codexTargetError(args, privateAgent = false) {
  if (args.execution?.agent !== "codex" && args.agent !== "codex") return;
  if (privateAgent || !["", "mac", "mac-local", "local", "auto"].includes(String(args.device ?? "").toLowerCase()))
    return "Codex 仅在 Mac 上运行，远端仅支持 Claude Code";
}

export { DEFAULT_EXECUTION } from "./execution-default.mjs";
