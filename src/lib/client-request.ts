export async function sendJson<T = unknown>(url: string, method: "POST" | "PATCH" | "DELETE", data?: unknown): Promise<T> {
  const response = await fetch(url, {
    method, headers: { "Content-Type": "application/json" },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error?.message ?? "操作未完成，请稍后重试。");
  return result as T;
}
