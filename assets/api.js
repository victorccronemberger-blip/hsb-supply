function hsbFetch(path, options) {
  const splitHost = ["cyara.com.br", "www.cyara.com.br"].includes(location.hostname);
  const origin = splitHost ? "https://api.cyara.com.br" : location.origin;
  return fetch(new URL(path, origin), { ...options, credentials: "include" });
}
