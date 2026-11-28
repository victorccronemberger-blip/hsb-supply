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

## Contas e aprovação

O login individual usa matrícula e senha. O auto cadastro coleta nome, sobrenome, cargo, matrícula e senha e permanece pendente até aprovação administrativa. Os cinco cargos solicitados têm identificadores estáveis. Escolher um cargo no formulário nunca concede administração.

O primeiro administrador é criado pela tela de implantação, usando a chave anterior da empresa. Após esse primeiro cadastro, o acesso compartilhado anterior é desativado e suas sessões são encerradas. Nenhuma conta pessoal é criada automaticamente pelo deploy.

O painel administrativo aprova, rejeita ou suspende contas, configura regras por cargo e exceções individuais (herdar, permitir, negar). As regras iniciais dos cargos preservam os acessos anteriores; a administração define a política antes de aprovar funcionários. Administradores mantêm acesso integral. O próprio administrador não pode suspender ou remover seu acesso administrativo.

As permissões são aplicadas na API: consulta de estoque/histórico/relatórios, escrita de saldos/consumos/lote, importação de espelhos, alteração de parâmetros e restauração de backups. Exceções individuais substituem a regra do cargo. O servidor consulta as regras atuais, inclusive em sessões abertas. Não há divisão de dados por setor nem restrição de cópia de dados já autorizados para consulta.

Matrículas são texto, preservam zeros à esquerda e têm unicidade após normalização para maiúsculas. Senhas de 15 a 128 caracteres são armazenadas por scrypt com salt individual (N=32768, r=8, p=3), nunca como texto. Cookies são HttpOnly/Secure/SameSite. Limites de tentativas persistem no SQLite, e a troca de senha invalida as outras sessões. As consultas usam parâmetros, sem concatenação de entradas no SQL.

Contas, regras, sessões e registros administrativos ficam em tabelas próprias no banco persistente. Backups de estoque não carregam hashes de senha nem alteram as contas. Cada gravação de estoque registra o usuário autenticado pelo servidor, com um registro de autoria independente do histórico restaurável.
