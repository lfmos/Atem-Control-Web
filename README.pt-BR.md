# ATEM Control Web

**Controle audiovisual em tempo real, pensado para celular e tablet.**

[English](README.md) · [Arquitetura](docs/architecture.md) · [Rede](docs/network.md) · [Segurança](SECURITY.md)

![CI](https://github.com/lfmos/Atem-Control-Web/actions/workflows/checks.yml/badge.svg)

O projeto nasceu de uma necessidade real de operação audiovisual: simplificar o controle do ATEM Mini Pro por uma interface móvel, sincronizar operadores e funcionar na rede local sem depender da internet. A base 2.4.0 foi implantada em produção; a distribuição sanitizada 2.4.1-rc.2 é uma versão candidata independente e ainda não homologada fisicamente.

<img src="docs/images/mobile-demo.png" width="280" alt="Captura real da demonstração mobile, sem hardware conectado">

## Funcionalidades

- Seleção Preview, CUT/AUTO, MIX e passador manual.
- Video Out, microfones e encerramento protegido.
- WebSocket, reconexão e limite de dois identificadores de cliente.
- Acesso IPv4 dinâmico opcional pela interface autorizada; localhost por padrão.
- Indicação do motivo de bloqueio do encerramento.

## Experimente

Baixe ou clone o repositório e abra `demo/index.html` no navegador. A demonstração simula os comandos localmente e não acessa equipamentos. A captura acima é da própria demonstração.

## Instalação experimental

Requer Node.js 22+, npm, ATEM Mini Pro por Ethernet e rede isolada/confiável. Execute `npm ci --ignore-scripts --no-audit`, copie `.env.example` para `.env`, configure `ATEM_IP` e execute `npm start`. Abra `http://localhost:8080` no PC. Para acesso móvel, consulte [configuração de rede](docs/network.md). Não teste em horário de transmissão nem substitua a instalação de produção por esta versão candidata.

## Validação

`npm test` verifica sintaxe, controles Video Out, isolamento da demo, política de rede e travas do encerramento. A demo foi exercitada em Chromium em dimensões móveis e desktop. A CI instala as dependências pelo lockfile versionado, sem scripts de instalação, verifica a importação das bibliotecas e executa a auditoria npm; confira o resultado da execução. Os testes não homologam o ATEM físico. O lockfile está versionado. A integração física e a confirmação dos direitos de redistribuição permanecem pendentes. Não há autenticação ou TLS; não exponha à internet ou redes de visitantes.

A sequência de encerramento continua protegida: exige MIX/BKGD, exceto quando o Media Player 1 já está no Program. A alteração automática dessas configurações ainda não foi homologada.

Projeto independente, sem vínculo com Blackmagic Design. Contribuições originais sob [licença MIT](LICENSE); dependências de terceiros mantêm suas licenças.
