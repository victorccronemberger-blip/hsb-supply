# HSB Supply Web

Aplicação web móvel e desktop para cadastro de materiais, estoque, conferência de manobras, validação preventiva e preparação do Formulário NS. A primeira inicialização do banco usa os 4.483 materiais e os 484 registros do pacote V2.3. O backend é Express em Node.js e usa SQLite transacional. A operação requer conexão com o servidor.

## Implantação

No hPanel, use um Web App Node.js com o preset Express, Node.js 24, entrada `server.js`, comando de build `npm run build` e início `npm start`. O projeto escuta a porta indicada pelo ambiente. O diretório de aplicação contém arquivos privados. Direcione as requisições ao Express e preserve `private/` fora do diretório público estático. Somente `public/` contém recursos servidos diretamente.

Quando o caminho da aplicação está sob `domains/<domínio>/hbuilds/`, o banco fica em `domains/<domínio>/.hsb-supply/supply.sqlite`. Para outra estrutura, configure `HSB_DATA_DIR` com um caminho absoluto privado, persistente, gravável pelo processo e externo ao diretório das versões. Preserve esse caminho nos próximos deploys. O banco já existente tem precedência sobre a base inicial.

O acesso inicial usa a senha entregue separadamente ao responsável. A conta operacional é compartilhada. Para trocar o verificador, configure `HSB_PASSWORD_HASH` no formato `sal.hash`, em que o hash é scrypt da senha com o texto do sal, N=16384, r=8, p=1, saída de 64 bytes em hexadecimal. A sessão usa cookie HttpOnly, SameSite e HTTPS. O modo `HSB_LOCAL_HTTP=1` destina-se ao teste em loopback.

## Rotina no celular

Abra o endereço HTTPS e entre. O menu superior dá acesso aos dez módulos. Em Cadastro e estoque, use a busca por descrição, `cod:` ou `p12:`. Toque no código para editar e em **Ver detalhes** para expandir os campos do cartão. Em Lançamento em lote, baixe o modelo e carregue o XLSX preenchido, ou cole as cinco colunas. Confira a prévia e confirme.

Em **Importar espelho**, selecione o arquivo XLSX/XLSM. Em **Preparar e-mail NS**, use o seletor da própria tela para montar o rascunho. A preparação mantém o estoque intacto. O envio é feito no Outlook. O menu do navegador permite adicionar o atalho à tela inicial em navegadores compatíveis.

O indicador **Sincronizado** sinaliza a confirmação do servidor. Se dois aparelhos editarem uma versão divergente, o servidor rejeita a gravação antiga. A sessão apresenta uma ação para exportar a cópia local antes de recarregar. Em **Configurações e backup**, o JSON guarda a posição do estoque. Recuperar o estado com vínculos a lançamentos, conferências ou inventários exige a cópia do banco completo.

## Recuperação do banco completo

Na instalação do backend, indique o diretório persistente do banco e um diretório de destino privado que já exista. É possível fazer a cópia com a aplicação atendendo a equipe.

```sh
HSB_DATA_DIR=/caminho/privado/.hsb-supply npm run backup:database -- /caminho/privado/copias
```

O comando publica `supply.sqlite` em um diretório novo após verificar a integridade. A saída informa revisão, data e hora, caminho e SHA-256. Guarde a cópia e o SHA-256 no armazenamento privado da empresa, em volume separado. A cópia inclui contas e permissões, saldos, rascunhos, originais de espelhos, inventários, fotos, aprovações e chaves de reenvio. As sessões são renovadas com novo login após a recuperação.

Para ensaiar a recuperação, confira o SHA-256, copie o arquivo como `supply.sqlite` para um diretório privado vazio e inicie a mesma versão do backend com `HSB_DATA_DIR` apontando para esse diretório. Confira a revisão, os saldos, o acesso e os documentos. Após autorizar a troca em produção, interrompa as novas gravações, preserve o diretório anterior e só então aponte o backend para o diretório recuperado. Compare os registros feitos após o horário da cópia antes de reabrir lançamentos. O teste descartável `npm run test:recovery` verifica esse processo sem copiar nem alterar o estoque da empresa.

## Conferência da publicação

Confirme o login HTTPS, a quantidade de materiais, a abertura do espelho pelo seletor de arquivos do aparelho e a cópia do formulário para o Outlook. Verifique em um segundo aparelho os lançamentos autorizados. Uma sessão anônima deve receber HTTP 401 em `/api/state`. O endpoint público `/health` informa apenas a disponibilidade do serviço.


## Regras de movimentação e conferência

Durante a conferência, abra **Transferir checklist para um colega**, escolha a pessoa e confirme. Ela encontra a checklist em **Retomar conferência**, com as verificações já feitas, o espelho original, as notas vinculadas e o recado opcional. Se a resposta do envio demorar, use **Verificar transferência** para consultar a mesma operação. O lançamento no físico acontece ao finalizar a conferência.

Se a conexão cair com a checklist aberta, o Cyara guarda as alterações na sessão daquela aba e tenta sincronizá-las quando a conexão retorna. Aguarde **Rascunho salvo na sua conta** antes de fechar a aba ou trocar de aparelho.

A coluna Confirmação do espelho representa a entrada efetivamente recebida. Uma entrada de 50 sobre saldos sistêmico de 100 e físico de 80 resulta em sistêmico de 100 e físico de 130. A referência sistêmica vem do PDF ou de um lançamento sistêmico autorizado. O saldo sistêmico e o físico mantêm suas próprias datas. Contagens absolutas posteriores à entrada têm precedência no campo contado.

A importação calcula toda a carga antes de aplicá-la. O backend repete o cálculo a partir dos registros armazenados e rejeita saldos incompatíveis. Reimportar a versão atual conserva o estado. Uma revisão aplica a diferença entre as quantidades confirmadas, incluindo correções para zero. Informe o identificador da manobra antes de selecionar o arquivo. Use principal para a primeira manobra e um identificador diferente para outra entrada independente do mesmo dia. Uma revisão deve repetir o identificador da manobra original. O histórico e o XLSX exibem esse identificador.

A base histórica anterior ao controle de contribuição conserva os saldos existentes. Revisões que alterem as quantidades dessa base exigem conferência e ajuste manual. O sistema sinaliza esse caso para evitar estimar quanto de cada movimento histórico permanece no saldo. O lançamento em lote e a edição individual registram saldos finais de contagem.

A validação preventiva observa a idade do saldo escolhido na configuração de decisão. Acuracidade usa comparações de saldos da mesma data com físico de contagem independente. Entradas posteriores atualizam a origem do físico para movimento. Antes de restaurar um JSON, o servidor conserva o estado anterior na tabela privada restore_backups do banco.

## Similares, substitutos e envio pelo CD

A Lista Crítica, o Relatório NS, o Observatório e a ficha mostram os vínculos do cadastro com os saldos e as referências de cada código. Um substituto oficial com saldo sistêmico positivo gera **Possível bloqueio no CD**. Vínculos mapeados, inversos e de família aparecem com sua origem para validação. O alerta usa o sistêmico do substituto, mesmo quando o físico está em zero. As quantidades sugeridas continuam vinculadas ao código principal.

O NS inclui os vínculos de materiais faltantes, parciais selecionados e códigos incluídos nas listas críticas. Use **Atualizar saldos** antes de enviar para consultar a posição mais recente e preservar a classificação do e-mail. O Excel da Lista Crítica e do Observatório inclui uma aba filtrável com cada relação. A checklist e a planilha preenchida da Manobra seguem os códigos comprados no espelho e nas notas vinculadas.

## PDFs do hospital

Em **Conferência**, escolha **Nota fiscal** ou abra um espelho e use **Carregar PDF da nota**. O formulário CATE687 informa número da NF, emissão, controle e quantidades declaradas. A prévia valida a numeração das páginas e o total de linhas. Linhas repetidas do mesmo código e unidade são somadas, com as ocorrências preservadas para consulta. Confirme na checklist as quantidades realmente recebidas.

Na importação do saldo, use o relatório WATE2110 completo. Confira a emissão e o total de páginas e códigos, depois confirme a coluna **Saldo** como referência sistêmica. A importação preserva os registros físicos e os saldos dos códigos ausentes. O servidor recusa um relatório se ele voltaria a uma referência sistêmica anterior.

Em **Relatórios e consultas**, use **Consultar substitutos pelo PDF** para conferir os códigos do arquivo e os vínculos do catálogo. A consulta usa os saldos atuais do Cyara e exporta cada relação em Excel. Os códigos sem relações registradas aparecem no resultado para revisão.

Em **Resuprimentos**, carregue a lista organizada para começar pelos códigos zerados no saldo sistêmico do Cyara. Confira o estoque físico e os similares de cada código. Informe a quantidade e marque **Revisado para pedir**. O Excel do pedido inclui somente os materiais marcados e uma aba com os vínculos. Ao exportar, o Cyara reconfirma os saldos e pede nova revisão se a posição do código ou dos seus substitutos mudou.

O seletor **Carregar PDFs das notas** aceita vários arquivos e mantém cada NF em sua própria linha de confirmação. Você pode acrescentar arquivos à prévia ou à checklist aberta e filtrar por documento. Use a busca para localizar o código, a descrição ou a referência da NF.
