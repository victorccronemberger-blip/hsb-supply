(async () => {
  const version = new URL(document.currentScript.src).search;
  const asset = (name) => "/assets/" + name + version;
  try {
    const me = await hsbFetch("/api/me", { cache: "no-store" });
    if (me.status === 401) {
      location.replace("/miniapp/");
      return;
    }
    if (!me.ok) throw Error();
    const account = await me.json();
    const response = await hsbFetch("/api/state", { cache: "no-store" });
    if (response.status === 401) {
      location.replace("/");
      return;
    }
    if (!response.ok) throw Error();
    window.hsbBoot = {
      account,
      state: await response.json(),
      revision: Number(response.headers.get("X-HSB-Revision")),
      updatedAt: response.headers.get("X-HSB-Updated-At"),
    };
    [window.hsbReceiptRules, window.hsbExcel, window.hsbSubstitutes] = await Promise.all([
      import(asset("receipt-rules.js")),
      import(asset("xlsx.js")),
      import(asset("stock-substitutes.js")),
    ]);
    const script = document.createElement("script");
    script.src = asset("app.js");
    document.body.append(script);
  } catch {
    document.querySelector("#content").textContent =
      "Não foi possível carregar o estoque. Verifique a conexão e recarregue a página.";
  }
})();
