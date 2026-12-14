# ATEM Control Web

[English](README.md)

Painel web local responsivo para o ATEM Mini Pro, desenvolvido para simplificar operações audiovisuais reais. Gateway Node.js, sincronização WebSocket e interface mobile-first.

**Candidato à revisão pública:** derivado da base 2.4.0 utilizada em produção, mas ainda não homologado com suas novas configurações e dependências. Não substitua a instalação atual por este pacote.

## Funcionalidades

Seleção Preview das quatro entradas HDMI e Media Player 1, CUT/AUTO, duração MIX, passador manual, Video Out, microfones, encerramento protegido, reconexão e limite de dois identificadores de cliente.

## Demonstração

Abra `demo/index.html` no navegador. É uma simulação local, sem comandos para hardware.

## Instalação experimental

Node.js 22+, npm e ATEM Mini Pro por Ethernet. Copie `.env.example` para `.env`, configure `ATEM_IP`, execute `npm install` e `npm start`. Acesse `http://localhost:8080`. O acesso externo ao PC é desabilitado por padrão. Configure `WEB_HOST`, `LAN_IPS` e `LAN_CIDR` para permitir somente uma rede confiável e restrinja o firewall. Não exponha o serviço à internet.

`npm test` executa verificações estáticas. As dependências são provisórias: o ZIP original não possui o lockfile. Os instaladores específicos da instalação real foram excluídos.

Pendências: confirmar dependências e licenciamento, testar integração física, revisar acesso por IP dinâmico e travas do encerramento. Projeto não oficial, sem vínculo com Blackmagic Design.
