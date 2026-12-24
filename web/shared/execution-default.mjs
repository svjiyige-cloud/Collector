// Only for user tasks. Keep the selection explicit all the way to the CLI.
export const DEFAULT_EXECUTION = Object.freeze({ agent: "claude", model: "glm-5.4[1M]" });

export function matchesDefault(execution) {
  return execution?.agent === DEFAULT_EXECUTION.agent && execution.model === DEFAULT_EXECUTION.model && !execution.effort;
}
