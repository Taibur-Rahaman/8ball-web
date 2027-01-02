// Step508: configurable base path. Default "/" (staging root);
// VITE_BASE_PATH=/play/ builds for 8ballx.site/play/ while the
// homepage stays untouched. Vite exposes it as BASE_URL.
export function normalizeBase(value) {
    if (typeof value !== "string") return "/";
    let v = value.trim();
    if (!v || v === "/" || v === "./") return "/";
    if (!v.startsWith("/")) v = "/" + v;
    if (!v.endsWith("/")) v += "/";
    return v;
}
function envBase() {
    try {
        if (typeof import.meta !== "undefined" && import.meta.env) {
            return import.meta.env.BASE_URL;
        }
    } catch { /* Node tests */ }
    return "/";
}
export const BASE_PATH = normalizeBase(envBase());
/** Prefix a root-absolute app path with the base. Root mode: unchanged. */
export function withBase(path, base = BASE_PATH) {
    if (typeof path !== "string" || !path.startsWith("/")) return path;
    const b = normalizeBase(base);
    if (b === "/") return path;
    if (path === b.slice(0, -1) || path.startsWith(b)) return path;
    return b.slice(0, -1) + path;
}
