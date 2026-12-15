export const API_URL = (import.meta.env.VITE_API_URL || import.meta.env.VITE_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

const tokenEvent = "getcylinder:session";

export function getToken() {
  return sessionStorage.getItem("token") || localStorage.getItem("token");
}

export function setToken(token) {
  localStorage.removeItem("token");
  if (token) sessionStorage.setItem("token", token);
  else sessionStorage.removeItem("token");
  window.dispatchEvent(new Event(tokenEvent));
}

export function subscribeToToken(callback) {
  window.addEventListener(tokenEvent, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(tokenEvent, callback);
    window.removeEventListener("storage", callback);
  };
}

export async function api(path, { method = "GET", body, signal, token = getToken(), format = "json", idempotencyKey } = {}) {
  const headers = {};
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API_URL}${path}`, {
    method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.ok && format === "blob") return response.blob();
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && token && token === getToken()) setToken(null);
    const error = new Error(data?.message || data?.errors?.[0]?.msg || `Request failed (${response.status})`);
    error.status = response.status;
    error.fields = Object.fromEntries((data?.errors ?? []).map(({ path, msg }) => [path, msg]));
    throw error;
  }
  return data;
}
