# Cyara Mini App

Aplicativo React 19 / Vite, conectado à API de produção `https://api.cyara.com.br` quando hospedado em `cyara.com.br`. O acesso de produção é `https://cyara.com.br/miniapp/`.

- `npm ci`, `npm test`, `npm run build:miniapp` produzem os arquivos em `dist-miniapp/`.
- A branch privada `design-prototype` contém o código React. A branch `frontend` contém os arquivos publicados na Hostinger. A branch `main` contém a API Node e os módulos operacionais.
- `npm run dev` abre o Mini App; o proxy local de desenvolvimento usa a API na porta 31853 e os módulos operacionais estáticos na porta 31852. Nenhuma dessas portas é usada em produção.
- A prévia aprovada permanece disponível em `/design/`. O Mini App usa dados reais; exemplos visuais ficam limitados à prévia.
- O manifesto, os ícones e `sw.js` estão na pasta `miniapp/` da branch `frontend`. O cache contém somente arquivos da interface. Respostas autenticadas e saldos não são armazenados pelo service worker.
- Lançamentos são enviados a `POST /api/movements`. Cada operação tem UUID, revisão e confirmação persistida. Repetir a mesma solicitação confirma o resultado anterior. Alterações concorrentes recebem 409 e exigem revisão dos saldos.
- Entrada soma aos saldos; contagem define um saldo absoluto; retirada física e baixa sistêmica têm campos independentes. Horários de alteração e auditoria são gerados pelo servidor.
- Módulos operacionais são carregados em `/operacao/?embed=1&view=...`, com navegação e estilo integrados ao aplicativo. Eles usam a mesma API e o mesmo controle de revisões.

Publicação: primeiro atualizar `main` e verificar `/health` com `miniappVersion: 1`; depois publicar `dist-miniapp/`, manifesto, ícones e worker na branch `frontend`, preservando `/design/` e `/operacao/`. A automação `production-smoke` verifica login, estado, versões e hashes dos arquivos publicados. Testes com movimentação usam banco temporário; a verificação de produção é somente leitura.
