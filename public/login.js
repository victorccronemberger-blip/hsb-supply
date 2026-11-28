const form = document.querySelector("form");
form.onsubmit = async (event) => {
  event.preventDefault();
  const status = form.querySelector("[role=status]"),
    button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "Entrando…";
  try {
    const response = await hsbFetch("/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
      body: JSON.stringify({ password: form.elements.password.value }),
    });
    if (response.ok) {
      location.replace("/app");
      return;
    }
    status.textContent =
      response.status === 429
        ? "Muitas tentativas. Tente novamente em dez minutos."
        : "Confira a senha e tente novamente.";
  } catch {
    status.textContent = "Sem conexão com o servidor.";
  }
  button.disabled = false;
};
