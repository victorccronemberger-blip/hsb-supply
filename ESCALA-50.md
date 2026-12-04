# Cyara para 50 pessoas

## Meta

A equipe deve conseguir trabalhar em paralelo, retomar após uma falha e apurar quem registrou cada movimento. O cenário de aceitação inclui 50 contas, recebimentos concorrentes, estoque sistêmico separado do físico e revisão das exceções por cargo.

| Fluxo | Cenário de aceitação |
| --- | --- |
| Aux. de Suprimentos | Retomar o espelho, conferir uma linha, marcar falta e transferir a pendência com o código de origem. |
| Almoxarife | Conferir mercadoria, vincular notas ao espelho, fechar a manobra e obter Excel e NS do mesmo recebimento. |
| Coordenador | Acompanhar exceções com responsável e prazo, identificar entregas duplicadas e aprovar inventários quando autorizado. |
| Supervisor | Revisar itens críticos, divergências e trilha de auditoria com acesso ao evento de origem. |
| Coorporativo | Consultar indicadores e relatórios com a unidade, o período e a origem dos saldos. |

A tabela descreve cenários de uso. As permissões efetivas são as já configuradas pela administração. Os testes usam as permissões padrão e exercitam exceções sem mudar a equipe de produção.

## Entregas e critérios

1. **Recebimento concorrente.** Fechar rascunhos distintos sem disputar uma revisão prévia global. Repetir a confirmação após resposta perdida e reinício com o mesmo identificador. Quando duas pessoas fecharem a mesma manobra, confirmar uma vez e manter disponível o rascunho da outra. Saldo físico, auditoria e autoria devem bater por recebimento.
2. **Notas, espelhos e divergências.** Registrar o vínculo entre a nota, a manobra e os materiais. Sinalizar referências ausentes ou ambíguas. Conferir o Excel preenchido, o NS e o histórico usando o mesmo vínculo.
3. **Controle de estoque e itens críticos.** Ligar faltas recorrentes e divergências aprovadas aos itens críticos e à lista de Atenção, com responsável, prazo e evidência de origem. Testar a recuperação do PDF sistêmico e a aprovação do inventário durante movimentações.
4. **Operação da equipe.** Validar os cenários dos cinco cargos, simular perda de conexão e retomada e medir o desempenho em um ambiente com recursos comparáveis aos de produção. Conferir a recuperação de backup em banco descartável.

## Verificação repetível

`npm run test:scale` usa um banco descartável e autentica 50 contas fictícias, dez por cargo. Executa 50 fechamentos simultâneos, disputa pelo mesmo espelho, bloqueio por Atenção e reenvio após reinício. Os tempos de login e fechamento são resultados desse ambiente. Validações em produção podem consultar o estado publicado e a interface com uma sessão autorizada.

`npm run test:recovery` faz uma cópia completa com a aplicação ativa e inicia outra instância a partir dela. Verifica saldos e horários, permissões, espelho original, rascunho, foto, aprovação de inventário, Atenção e reenvio dos identificadores de movimentações sem crédito em duplicidade.

O fluxo de transferência mantém a versão da checklist, o espelho original, os vínculos com as notas e o registro de quem entregou e recebeu a conferência. A conta de destino precisa estar ativa e ter acesso à conferência e ao estoque. Uma transferência deixa a checklist sob responsabilidade dessa conta até novo envio ou fechamento. O teste de recuperação verifica também a retomada dessa posse e o reenvio da mesma transferência após restaurar a cópia.
