export function telemetryRoute(path: string) {
  if (path === "/p" || path.startsWith("/p/")) return "/p/[personal-gift]";
  return path;
}
