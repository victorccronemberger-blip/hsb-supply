(async () => {
  try {
    const response = await hsbFetch("/api/state", { cache: "no-store" });
    if (response.status === 401) {
      location.replace("/");
      return;
    }
    if (!response.ok) throw Error();
    window.hsbBoot = {
      state: await response.json(),
      revision: Number(response.headers.get("X-HSB-Revision")),
      updatedAt: response.headers.get("X-HSB-Updated-At"),
    };
    window.hsbReceiptRules = await import("/assets/receipt-rules.js");
    const script = document.createElement("script");
    script.src = "/assets/app.js";
    document.body.append(script);
  } catch {
    document.querySelector("#content").textContent =
      "Não foi possível carregar o estoque. Verifique a conexão e recarregue a página.";
  }
})();
