# HSB Supply Web

Aplicação web móvel e desktop para cadastro de materiais, estoque, conferência de manobras, validação preventiva e preparação do Formulário NS. A primeira inicialização do banco usa os 4.483 materiais e os 484 registros do pacote V2.3. O backend é Express em Node.js e usa SQLite transacional. A operação requer conexão com o servidor.

## Implantação

No hPanel, use um Web App Node.js com o preset Express, Node.js 24, entrada `server.js`, comando de build `npm run build` e início `npm start`. O projeto escuta a porta indicada pelo ambiente. O diretório de aplicação contém arquivos privados. Direcione as requisições ao Express e preserve `private/` fora do diretório público estático. Somente `public/` contém recursos servidos diretamente.

Quando o caminho da aplicação está sob `domains/<domínio>/hbuilds/`, o banco fica em `domains/<domínio>/.hsb-supply/supply.sqlite`. Para outra estrutura, configure `HSB_DATA_DIR` com um caminho absoluto privado, persistente, gravável pelo processo e externo ao diretório das versões. Preserve esse caminho nos próximos deploys. O banco já existente tem precedência sobre a base inicial. Use o backup JSON da aplicação para transferência entre instalações.

O acesso inicial usa a senha entregue separadamente ao responsável. A conta operacional é compartilhada. Para trocar o verificador, configure `HSB_PASSWORD_HASH` no formato `sal.hash`, em que o hash é scrypt da senha com o texto do sal, N=16384, r=8, p=1, saída de 64 bytes em hexadecimal. A sessão usa cookie HttpOnly, SameSite e HTTPS. O modo `HSB_LOCAL_HTTP=1` destina-se ao teste em loopback.

## Rotina no celular

Abra o endereço HTTPS e entre. O menu superior dá acesso aos dez módulos. Em Cadastro e estoque, use a busca por descrição, `cod:` ou `p12:`. Toque no código para editar e em **Ver detalhes** para expandir os campos do cartão. Em Lançamento em lote, baixe o modelo e carregue o XLSX preenchido, ou cole as cinco colunas. Confira a prévia e confirme.

Em **Importar espelho**, selecione o arquivo XLSX/XLSM. Em **Preparar e-mail NS**, use o seletor da própria tela para montar o rascunho. A preparação mantém o estoque intacto. O envio é feito no Outlook. O menu do navegador permite adicionar o atalho à tela inicial em navegadores compatíveis.

O indicador **Sincronizado** sinaliza a confirmação do servidor. Se dois aparelhos editarem uma versão divergente, o servidor rejeita a gravação antiga. A sessão apresenta uma ação para exportar a cópia local antes de recarregar. Uma restauração JSON substitui o estado compartilhado. Em **Configurações e backup**, salve a cópia anterior antes de confirmar uma restauração.

## Conferência da publicação

Confirme o login HTTPS, a quantidade de materiais, a abertura do espelho pelo seletor de arquivos do aparelho e a cópia do formulário para o Outlook. Verifique em um segundo aparelho os lançamentos autorizados. Uma sessão anônima deve receber HTTP 401 em `/api/state`. O endpoint público `/health` informa apenas a disponibilidade do serviço.
