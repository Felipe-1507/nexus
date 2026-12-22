# 0012: Acesso pelo celular

**Status:** aceita (2026-12-15).

## Contexto

- Às vezes é preciso conversar com o Claude deste computador longe dele (mexendo num servidor, por exemplo).
- O Claude Code, as conversas e as notas ficam no computador. O celular precisa falar com ele, não ter uma cópia.
- Quem manda mensagem ao Claude consegue fazê-lo executar comandos: o acesso precisa ser bem fechado.

## Decisão

- O próprio Nexus serve uma página (`MobileServer`, no main). Vem **desligada**; liga-se em Configurações → Celular.
- Escuta **só no endereço do Tailscale** (placa com esse nome e faixa 100.64.0.0/10), nunca em todas as redes. O
  Tailscale já cifra o tráfego e só aceita aparelhos da conta, por isso HTTP simples.
- Além da rede, **senha**: guardada como scrypt em `mobile-access.json`, fora do backup. Cinco erros bloqueiam por 15
  minutos. O login vale 30 dias, em cookie `HttpOnly` e `SameSite=Strict`; trocar a senha desconecta todos.
- Só passa uma **lista fechada de canais** (`MOBILE_CHANNELS`), pelo mesmo dispatcher e contrato zod da janela. Ficam de
  fora modo de permissão, instruções, arquivos e configurações. "Sempre permitir" também: só no computador.
- Notas e galáxia (0.16.0) entram **só para leitura**: criar, editar ou apagar nota, e abrir anexo, só no computador.
- `Host` e `Origin` são conferidos, contra sites que tentem falar com a página pelo navegador do celular.
- Eventos por SSE. Cada conexão começa com o estado completo (`MobileSnapshot`), porque o iPhone derruba a conexão
  quando a tela apaga.
- A tela (`src/renderer/mobile.html`) reaproveita os componentes do chat por uma ponte com a forma de `window.nexus`.

## Consequências

- Com o computador desligado ou suspenso não há acesso. Enquanto ligado, o recurso impede a suspensão automática.
- A página não funciona sem Tailscale, nem na rede local.
- Canal novo no celular exige entrar em `MOBILE_CHANNELS` de propósito.

## Anexos em pedaços (0.20.1)

O iPhone derruba a conexão e pausa a página quando a tela apaga, então um envio único de um arquivo grande se perdia inteiro. O celular passou a mandar o arquivo em pedaços de 1 MB, em binário (sem o base64, um terço menor), por `/api/upload/<id>` (`mobile-uploads.ts` e `mobile/upload.ts`). Ao voltar, continua de onde parou. No fim, o servidor chama o mesmo `attachments:save` do computador. Cada envio pertence ao login que o começou, fica só na memória (no máximo 3) e some depois de 1 hora parado.

### Correção (0.20.3)

No iPhone real, o envio não saía do primeiro pedaço: as medições no computador mostram o pedaço de 1 MB chegando inteiro a cada 62 s (prazo do pedido mais a espera) e a conexão respondida, sem a página avançar. A causa provável é o corpo do pedido ser um trecho do arquivo (`Blob`). Agora cada pedaço é lido para a memória e sai por `XMLHttpRequest` (que informa o andamento); se a resposta não vier em 4 s, a página pergunta por `GET /api/upload/<id>` quanto chegou e segue dali. As falhas do caminho vão para o registro do computador.
