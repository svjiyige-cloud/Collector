import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { gwFreshToken } from "@/lib/platform-auth";

export async function generateContent(prompt: string): Promise<{ answer: string; model: string }> {
  const token = await gwFreshToken();
  const res = await fetch(`${GW_URL ? ticketEndpoint(GW_URL) : ""}/api/content`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ prompt }),
    signal: AbortSignal.timeout(95000),
  });
  if (!res.ok) throw new Error(`Content HTTP ${res.status}`);
  return res.json();
}
