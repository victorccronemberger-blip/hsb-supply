const camera = document.createElement("input");
camera.type = "file";
camera.accept = "image/*";
camera.setAttribute("capture", "environment");
camera.hidden = true;
document.body.append(camera);

let scanner;
function scanMaterial() {
  camera.click();
}

camera.onchange = async () => {
  const image = camera.files[0];
  camera.value = "";
  if (!image) return;
  const url = URL.createObjectURL(image);
  try {
    scanner ||= new ZXingBrowser.BrowserMultiFormatReader();
    const result = await scanner.decodeFromImageUrl(url);
    const code = result.getText().trim();
    const candidates = state.items.filter(item => item.code === code || item.p12 === code);
    if (!candidates.length) {
      toast("Código lido: " + code + ". Nenhuma correspondência no cadastro.");
      return;
    }
    if (candidates.length === 1) {
      edit(candidates[0].code);
      return;
    }
    showModal(`<h2>Escolha o material</h2>${table(
      ["Código", "P12", "Descrição", "Sistêmico", "Físico"],
      candidates.map(item => `<tr><td><button class="link" onclick="edit('${esc(item.code)}')">${esc(item.code)}</button></td><td>${esc(item.p12)}</td><td>${esc(item.name)}</td><td>${fmt(item.s)}</td><td>${fmt(item.f)}</td></tr>`).join("")
    )}<button class="btn" onclick="closeModal()">Fechar</button>`);
  } catch {
    toast("Não consegui ler o código de barras ou QR. Enquadre a etiqueta inteira e tente novamente.");
  } finally {
    URL.revokeObjectURL(url);
  }
};
