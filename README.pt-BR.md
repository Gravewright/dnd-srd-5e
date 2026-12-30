# DnD 5e SRD

Sistema de quinta edição para o Gravewright VTT, com as regras de **2014 / SRD 5.1** e **2024 / SRD 5.2.1**. **0.4.0 Alpha**.

[English](README.md) · [Marketplace](https://github.com/Gravewright/marketplace/releases/tag/gravewright.5e-srd-v0.4.0) · [Baixar ZIP](https://github.com/Gravewright/dnd-srd-5e/releases/tag/v0.4.0) · [Notas da versão](docs/releases/0.4.0.md) · [Reportar problema](https://github.com/Gravewright/dnd-srd-5e/issues)

Um pacote só reúne fichas de personagem, monstro e item, compêndios do SRD, criação guiada de personagem, ordem de turnos e automação para as duas edições.

Projeto independente, sem afiliação ou endosso da Wizards of the Coast. Não inclui artes oficiais, livros nem conteúdo premium.

## Requisitos

| Componente | Versão |
| --- | --- |
| [Gravewright VTT](https://github.com/Gravewright/gravewright/releases) | **0.6.0 ou mais recente** |
| [Translator](https://github.com/Gravewright/translator), para português ou espanhol | **0.1.8 ou mais recente** |

## Instalar

1. O proprietário do host abre **Sistemas → Instalar sistema** e instala o **DnD 5e SRD** pelo Marketplace.
2. Crie uma mesa com o **DnD 5e SRD**. Em uma mesa existente, selecione a versão em **Configurações → Extensões** e recarregue as páginas abertas.
3. O mestre escolhe a edição em **Configurações → Preferências → Configurações do DnD 5e SRD → Edição de regras**. O padrão é 2014.
4. Para português ou espanhol, ligue o Translator na mesa. Cada pessoa escolhe o idioma em **Configurações → Preferências**.

Para instalar de um arquivo, baixe o ZIP da [release](https://github.com/Gravewright/dnd-srd-5e/releases/tag/v0.4.0), confira o SHA-256 e use **Sistemas → Instalar sistema → Instalar de ZIP**.

## Edição de regras

A edição vale para a mesa inteira: compêndios, criação, fichas, itens, diários, tokens e combate. Trocar a edição não converte nem exclui nada. Os documentos da outra edição ficam ocultos até ela ser selecionada de novo; os que não têm edição estão sempre disponíveis.

## Fichas

- **Personagem:** abas Principal, Magias, Inventário, Características, Efeitos e Biografia. A faixa do topo mostra a imagem do personagem. Os favoritos vêm primeiro e são usados com um clique.
- **Monstro:** atributos, ações, ações bônus, reações, ações lendárias, magias e traços em uma página só.
- **Itens:** onze tipos, cada um com a sua ficha.
- **Jogo e edição:** a ficha abre pronta para jogar. O **Modo de edição** mostra os campos e as configurações. **Ler**, no menu **⋮** da linha, mostra a regra completa.
- **Rolagens:** o resultado sai no chat, público ou só para o mestre. Shift+clique rola normal, Ctrl/Command+clique com vantagem e Alt+clique com desvantagem.
- **Perícias:** o check é treinada, a bolinha dourada é especialista e a meia bolinha é metade da proficiência. O Jack of All Trades do bardo preenche as meias bolinhas sozinho.
- **Origem do valor:** passe o mouse em CA, ataque, CD ou perícia para ver de onde vem o número.

PV, recursos, equipamento, magias preparadas, moedas, XP, condições e anotações são editados durante o jogo. O lápis abre o resto: atributos, CA, PV máximo, deslocamento, iniciativa, perícias, salvaguardas, idiomas, proficiências, defesas, espaços de magia, raça, classe, antecedente e nível.

## Personagens

- **Novo Personagem** pergunta como começar e lista as fontes em uso. **Guiado** passa por espécie ou raça, antecedente, classe, atributos, escolhas e uma revisão final; nada é salvo antes da confirmação. **Manual** abre a ficha com todos os campos prontos para digitar.
- Uma mesa sem o SRD e sem módulo de conteúdo pode criar as próprias raças, antecedentes, classes, equipamentos e magias em **Itens**. A criação guiada e a subida de nível usam esses itens, e eles podem ser arrastados para a ficha.
- Os atributos usam os valores padrão, rolagens de 4d6, compra de 27 pontos ou valores combinados com o mestre.
- **Subir de nível** acrescenta um nível de classe, até o 20, inclusive de uma nova multiclasse. É preciso ter uma classe de um compêndio ou dos itens da mesa.
- **Fontes de personagem**, em **Configurações do DnD 5e SRD**, tem uma caixa para o SRD de cada edição, uma para cada módulo de conteúdo instalado, uma para os compêndios da mesa e uma para os itens da mesa. Tudo o que estiver marcado pode ser usado junto. Para subir de nível, o personagem precisa que as fontes que ele usa estejam marcadas.
- Arrastar um item do compêndio para a ficha cria uma cópia independente.

Um módulo de conteúdo aparece na lista quando traz compêndios de itens e aceita a versão deste sistema. Itens sem edição valem nas duas.

## Mercadores e tesouro

Comprar, vender, pegar o saque e dividir dinheiro na mesa mudam a ficha do personagem: as moedas em **Inventário** e as armas e outros itens nas suas listas. O item usa o preço escrito nele, em PP, GP, EP, SP ou CP. **Peças pelo custo** é quantas peças esse preço compra, como 20 flechas por 1 GP em 2024.

Itens sem preço no SRD, como a maioria dos itens mágicos, precisam de um preço do mestre.

## Combate

- **Ordem de turnos:** iniciativa de todos, só dos PNJs ou só dos ausentes; rodadas, pausa e condições que expiram. O mestre conduz.
- **Ações com botão:** ataques, testes de resistência, dano, cura e condições, aplicados em cada alvo.
- **Tipos de dano:** cada parcela do dano usa a sua resistência, imunidade ou vulnerabilidade.
- **Raios e dardos:** um alvo para cada um.
- **Áreas:** o molde é posicionado no mapa com mouse, toque ou teclado, e as criaturas dentro dele já vêm marcadas.
- **Concentração:** as condições e o molde da magia saem quando a concentração acaba.
- **Enviar ao mestre:** o jogador rola a ação, e o mestre aplica nos monstros pelo chat.
- **Monstros:** sequências de ataques, recarga no início do turno, usos por dia, ações lendárias, Resistência Lendária e magias ligadas ao compêndio. **Adicionar ações do compêndio** leva tudo isso a um monstro que já está na mesa.
- **Marca de morte:** o monstro recebe com 0 PV; o personagem, após três falhas contra a morte ou morte instantânea. Curar tira a marca.
- **Descansos:** curto e longo, com a recuperação de cada edição.
- **O que o jogador vê:** só tokens à vista podem ser alvo. CA, PV e nome mascarado do inimigo ficam com o mestre.

## Compêndios

| | 2014 / SRD 5.1 | 2024 / SRD 5.2.1 |
| --- | ---: | ---: |
| Itens, magias, classes e origens | 1.259 | 1.277 |
| sendo magias | 319 | 339 |
| Monstros | 317 | 330 |

Ficam na pasta **DnD 5e SRD**, com uma subpasta por edição. Os jogadores leem itens e magias; os monstros são só do mestre até serem compartilhados. O botão **⋯** da pasta libera ou oculta uma edição inteira.

As coleções são parciais, e os textos estão em inglês. Veja a [cobertura e a procedência](compendiums/README.md).

## O que fica com a mesa

- Paredes e magias com vários efeitos à escolha, como Command, Prismatic Spray e Symbol: 12 magias em 2014 e 14 em 2024.
- Maestria com Armas, munição, cobertura, mãos ocupadas e custo de materiais.
- Alcance: a ação mostra **Fora do alcance**, mas não é bloqueada.
- Regras de monstro que o sistema não conseguiu ler com certeza ficam como texto na ficha.
- Durações sem um fim definido não expiram sozinhas.
- A automação roda no navegador. As condições dos monstros são retiradas pelo navegador do mestre, e nada roda depois que todos fecham a mesa.

A criatura está na área quando o molde cobre o centro de um dos quadrados ou hexágonos dela. As marcas podem ser mudadas antes de aplicar.

[AUTOMATION.md](AUTOMATION.md) detalha cada regra e o formato dos dados.

## Problemas

| Sintoma | Confira |
| --- | --- |
| Faltam compêndios | A versão do sistema selecionada na mesa e as permissões de leitura |
| Falta um personagem ou monstro | A edição de regras da mesa |
| Um módulo de conteúdo não está em **Fontes de personagem** | As versões do sistema que o módulo aceita e se ele está ligado na mesa |
| A interface continua em inglês | O Translator ligado na mesa e o idioma em **Preferências** |
| Um turno parou no meio | Reconecte e use o botão de tentar novamente da ordem de turnos |
| Uma alteração não foi salva | Mantenha a ficha aberta até resolver o erro |

Ao [reportar um problema](https://github.com/Gravewright/dnd-srd-5e/issues), informe as versões do VTT, do sistema e do Translator, a edição e os passos. Remova dados pessoais dos logs.

## Desenvolver

Exige **Node.js 22+**, **Python 3.14+**, [uv](https://docs.astral.sh/uv/) e uma cópia separada e inalterada do **VTT 0.6.0**. Não há dependências de npm.

```sh
git clone --branch v0.6.0 --depth 1 https://github.com/Gravewright/gravewright.git ../gravewright
export GRAVEWRIGHT_TEST_HOST_ROOT="$(realpath ../gravewright)"
uv sync --project "$GRAVEWRIGHT_TEST_HOST_ROOT" --locked
python scripts/validate_locales.py
python scripts/build.py
python scripts/validate_package.py
npm test
"$GRAVEWRIGHT_TEST_HOST_ROOT/.venv/bin/python" -B -X utf8 tests/run_host_tests.py
```

No Windows, o Python do host fica em `.venv\Scripts\python.exe`.

- `scripts/build.py` gera o `system.json` e um ZIP com SHA-256 em `dist/`. O mesmo código sempre gera os mesmos bytes. Ferramentas, testes e `server/` ficam fora do ZIP.
- Os textos da interface ficam em `locales/`. Os três catálogos precisam das mesmas chaves e marcadores, como `{count}`.
- `tests/e2e/review_server.py` cria uma mesa descartável para os testes de navegador. Nunca os aponte para uma mesa real.
- `server/` é uma referência arquivada e não faz parte do sistema.
- [Desempenho do combate](docs/performance.pt-BR.md) traz as medições e o benchmark.
- As [notas de versão](docs/releases) trazem o histórico de cada versão.

## Licenças

O código é [MIT](LICENSE.md). O conteúdo do SRD é **CC BY 4.0**, com a atribuição e as mudanças em [NOTICE.md](NOTICE.md). Os dados estruturados adaptados mantêm o [aviso MIT original](compendiums/THIRD-PARTY-DATA-LICENSE.txt). As fontes seguem a SIL Open Font License. Veja também a [política de conteúdo](CONTENT_POLICY.md).
