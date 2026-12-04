function hsbFetch(path, options) {
  const splitHost = ["cyara.com.br", "www.cyara.com.br"].includes(location.hostname);
  const origin = splitHost ? "https://api.cyara.com.br" : location.origin;
  if (new URLSearchParams(location.search).get("adminPrep") === "1") {
    if (path === "/api/me") path = "/api/admin/me";
    else if (path.startsWith("/api/") && !path.startsWith("/api/admin/")) {
      path = path.replace("/api/", "/api/admin/prep/");
    }
  }
  return fetch(new URL(path, origin), { ...options, credentials: "include" });
}
