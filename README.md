# Geploy

Painel web para que cada desenvolvedor gerencie **apenas os sistemas dos quais é dono** neste servidor: atualizar (`git pull`), iniciar, parar e reiniciar, sem precisar de acesso direto ao servidor.

## Como funciona

- Um **administrador** cadastra cada sistema pelo painel: nome, pasta do repositório no servidor, tipo de processo (Serviço Windows via NSSM, ou Site/App Pool do IIS) e o usuário dono.
- Cada **usuário comum** loga e só enxerga os sistemas que são dele. Toda ação (update/start/stop/restart) é resolvida no servidor a partir do registro cadastrado — o usuário nunca informa path ou nome de serviço, então não há como ele alcançar a pasta/serviço de outra pessoa.
- Toda ação fica registrada em um log de auditoria (quem, quando, o quê, saída do comando).

## Alertas por e-mail

Tela **SMTP** (admin) configura o servidor de envio (host, porta, usuário/senha, remetente) e permite enviar um e-mail de teste. Cadastre um **e-mail em cada usuário** (tela Usuários) para que os alertas cheguem:

- **Atualização suspeita**: quando a análise de risco encontra algo e a atualização fica pendente de aprovação, todos os admins com e-mail cadastrado recebem um aviso.
- **Sistema fora do ar**: um monitor interno verifica o status de todos os sistemas a cada minuto; se um sistema ficar fora do ar por **3 minutos seguidos**, é enviado um e-mail para todos os admins + o dono do sistema (só uma vez por queda, não fica repetindo — só alerta de novo se cair outra vez depois de ter voltado).

## Tema claro/escuro

Botão de sol/lua ao lado de "Minha conta" na barra lateral. A preferência fica salva no navegador de cada pessoa (`localStorage`), então cada usuário escolhe o seu sem afetar os outros.

## Estrutura

```
server/   API Node/Express (porta definida em server/.env)
client/   SPA React (Vite), consome a API
data/     banco SQLite (geploy.db) — fora do git
```

Usa o módulo `node:sqlite` nativo do Node 24+ (sem dependências nativas para compilar).

## Primeira instalação

```bash
cd server
npm install
copy .env.example .env   # edite os valores, veja abaixo
npm run seed-admin       # cria o primeiro usuário admin a partir do .env

cd ../client
npm install
```

### Variáveis de ambiente (`server/.env`)

| Variável | Descrição |
|---|---|
| `PORT` | Porta do Geploy. **Confira com `netstat -ano` antes** — este servidor já roda vários outros sistemas em outras portas. |
| `JWT_SECRET` | String aleatória longa para assinar as sessões. |
| `GEPLOY_MASTER_KEY` | 64 caracteres hex (32 bytes) para criptografar tokens git salvos no banco. Gere com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` | Usadas só pelo `npm run seed-admin`, para criar/resetar o primeiro admin. |
| `DB_PATH` | Caminho do arquivo SQLite (padrão `../data/geploy.db`). |

**Troque a senha do admin padrão assim que logar pela primeira vez** (tela Usuários → editar).

## Rodando em desenvolvimento

```bash
# terminal 1
cd server && npm run dev

# terminal 2
cd client && npm run dev
```

Acesse `http://localhost:5173` (o Vite faz proxy de `/api` para o server).

## Build de produção

```bash
cd client && npm run build
cd ../server && npm start
```

O `server` passa a servir o build do `client` (pasta `client/dist`) e a API, tudo na mesma porta (`PORT` do `.env`).

## Rodando como Windows Service (NSSM)

Já está instalado e rodando neste servidor assim (NSSM em `C:\nssm\win64\nssm.exe`, mesmo binário usado pelos outros sistemas):

```bat
nssm install Geploy "C:\Program Files\nodejs\node.exe" "C:\Sistemas\Geploy\server\src\index.js"
nssm set Geploy AppDirectory "C:\Sistemas\Geploy\server"
nssm set Geploy AppStdout "C:\Sistemas\Geploy\logs\service-out.log"
nssm set Geploy AppStderr "C:\Sistemas\Geploy\logs\service-err.log"
nssm set Geploy AppRotateFiles 1
nssm set Geploy Start SERVICE_AUTO_START
nssm start Geploy
```

- **Porta**: `server/.env` está com `PORT=5173` — reaproveita a regra de firewall já liberada (a mesma usada antes pelo Vite em desenvolvimento), então não precisou abrir porta nova. Acesse por `http://vm-sistemas:5173`.
- **Logs**: `logs/service-out.log` e `logs/service-err.log` (com rotação habilitada).
- **Gerenciar o serviço**: `nssm restart Geploy`, `nssm stop Geploy`, `sc query Geploy`.
- **Conta do serviço e permissões**: instalado com a conta padrão do NSSM (LocalSystem), igual aos demais serviços deste servidor — já tem os privilégios necessários para `sc.exe start/stop` e `appcmd.exe`. Trade-off documentado: essa conta tem controle total do servidor, então proteja bem `GEPLOY_MASTER_KEY`/`.env` e a senha do admin do Geploy. Uma alternativa mais restrita, se quiser endurecer depois, é criar uma conta de serviço dedicada e usar `sc sdset` para conceder só start/stop nos serviços específicos gerenciados.
- **Desenvolvimento depois do deploy**: como a porta 5173 agora é ocupada pelo serviço em produção, para rodar `client && npm run dev` localmente de novo, mude temporariamente `PORT` no `server/.env` para outra porta livre (ex.: `7070`) e ajuste o proxy em `client/vite.config.js` para apontar pra ela.

## Cadastrando um sistema (como admin)

Tela **Sistemas → Novo sistema**:
- **Pasta do repositório**: caminho local no servidor (ex.: `C:\Sistemas\NomeDoSistema`).
- **Tipo de processo**: Serviço Windows (informe o nome exato do serviço, igual ao `sc query`) ou Site IIS (nome do site e, opcionalmente, do App Pool para recycle no restart).
- **Credencial do Git**: necessária se o repositório for privado.
  - *HTTPS + Token*: gere um PAT (Personal Access Token) no GitHub/Azure DevOps/GitLab com permissão só de leitura (`repo`/`read_repository`) e cole aqui. Fica criptografado no banco. **O token é opcional**: se o admin deixar em branco, o card do sistema mostra "Configurar token" para o dono até ele mesmo cadastrar o próprio PAT — só depois disso o botão Atualizar libera. Um token já cadastrado pode ser **removido** (pelo admin na edição do sistema, ou pelo próprio dono no card) — o sistema volta a exigir um novo, útil ao trocar o dono do sistema.
  - *Chave SSH*: informe o caminho de um arquivo de chave privada (deploy key) já existente no servidor, dedicado a esse repositório.
  - **Importante**: se o repositório for privado, escolha *HTTPS + Token* ou *Chave SSH* — deixar em "Nenhuma" (achando que vai configurar depois) faz o Atualizar falhar com `could not read Username for 'https://github.com': terminal prompts disabled` (o git tentaria abrir uma tela de login que nunca aparece, já que o serviço roda sem área de trabalho; o Geploy corta isso na hora em vez de travar o processo). Geploy só avisa sozinho pra configurar token quando o tipo já está como *HTTPS + Token* e falta o valor — se o tipo estiver como "Nenhuma", não tem como saber que o repositório é privado antes de tentar.
- **Comandos pós-atualização (opcional)**: um comando por linha, executado nessa ordem na pasta do repositório logo após o `git pull` ter sucesso (ex.: `npm install`, `npm run build`, `node scripts/init-db.js`). Para na primeira falha. Esses são os comandos "de base" do sistema.
  - **Não inclua `cd C:\Sistemas\NomeDoSistema` nem `git pull`** — já começa na pasta do sistema e o pull já roda antes. Um `cd subpasta` funciona normalmente e vale para as linhas seguintes (ex.: `cd client` seguido de `npm install`/`npm run build` roda os dois dentro de `client/`), mas não sai da pasta do sistema (bloqueado por segurança).
- **Endereço interno / DNS público (opcional)**: onde o sistema roda (ex.: `vm-sistemas:3000`) e/ou o domínio público (ex.: `gcontrol.grupogadens.com.br`). Aparecem como links clicáveis no card, para quem for acessar o sistema não precisar perguntar.

## Cadastrando um sistema novo pelo assistente de deploy

Tela **Novo sistema** (`/deploy`, no menu de qualquer usuário logado — não só admin): em vez de preencher o cadastro manualmente, basta informar a **URL do repositório** (e credencial git, se for privado) e o Geploy:

1. **Clona** o repositório numa pasta de rascunho (`data/deploy-staging/`, fora de `C:\Sistemas` até a aprovação).
2. **Roda o mesmo scanner de padrões de risco** usado nas atualizações (`services/riskScan.js`) em toda a árvore de arquivos clonada (ignora `.git`, `node_modules`, `dist`, `build` etc.) e mostra os achados.
3. **Procura arquivos `.env.example` / `.env.sample` / `.env.template`** (raiz e subpastas) e monta um formulário com cada variável encontrada, pré-preenchido com o valor padrão do template — o admin ajusta os valores reais (senha de banco, chaves etc.) antes de criar o sistema.
4. **Sugere portas livres** (`netstat` + portas já usadas por sistemas cadastrados) para o admin escolher. A porta escolhida no **Endereço interno** (ex.: `vm-sistemas:3004`) é passada para o processo como variável de ambiente `PORT` (via NSSM, sem precisar de `.env`) — é essa a convenção que a maioria dos projetos Node usa (`process.env.PORT`). Se o projeto usar outro nome de variável para a porta, ajuste isso manualmente no `.env` gerado ou no código antes de aprovar.
5. Completa tipo de processo (Serviço Windows/NSSM ou Site IIS), nome do serviço, comando que inicia o sistema, comandos de instalação/pós-atualização e endereços — igual ao cadastro manual.

**Dono do sistema**: só o **admin** escolhe quem vai ser o dono (um dropdown com todos os usuários). Quando um usuário comum solicita o deploy, ele mesmo é o dono automaticamente — nem aparece a opção de escolher, e o servidor ignora qualquer `owner_user_id` diferente que chegue na requisição (nunca confia no que o cliente manda, só no usuário autenticado). Isso deixa cada um responsável pelos próprios sistemas, do mesmo jeito que já funciona para atualização/start/stop/restart.

**Nada é criado na hora.** Ao enviar, vira uma **solicitação de deploy pendente** (mesma tela **Aprovações**, junto com as atualizações suspeitas) — **mesmo que quem pediu seja um admin**, outro admin precisa aprovar. Só na aprovação o Geploy:

- Move a pasta clonada para o destino definitivo (`C:\Sistemas\<nome>`);
- Grava os `.env` com os valores preenchidos no formulário;
- Roda os **comandos de instalação** (o mesmo campo usado depois em cada atualização, ex.: `npm install`) uma vez, na pasta recém-criada, **antes** de criar o serviço — se falhar, nada é criado e o pedido continua pendente para o admin corrigir e tentar de novo;
- Cria e inicia o Windows Service via NSSM (ou deixa anotado para configuração manual, se for site IIS);
- **Libera a porta do Endereço interno no Firewall do Windows**, se ainda não estiver liberada: antes de criar qualquer regra, consulta as regras já existentes (via PowerShell `Get-NetFirewallRule`) — se alguma já libera entrada TCP naquela porta (do próprio Geploy ou de qualquer outro sistema/administrador), não duplica nada; senão, cria uma regra nova (`netsh advfirewall`) só para aquela porta, nomeada `Geploy - <nome do sistema> (<porta>/TCP)` para ficar fácil de achar depois. Essa checagem/criação não trava a aprovação se falhar — o sistema já está rodando no servidor nesse ponto, só fica um aviso no resultado para o admin liberar manualmente se precisar.
- Cadastra o sistema normalmente (dono, portas, endereços).

### Comando que inicia o sistema (campo "Comando que inicia o sistema")

Digite exatamente como você rodaria no terminal, dentro da pasta do sistema — o Geploy sempre executa por trás de um `cmd.exe /c`, então `npm start`, `npm run start:prod`, um `.exe`/`.bat` ou um comando com argumentos funcionam todos do mesmo jeito, sem precisar indicar caminho completo do `node.exe` nem nada por trás de aspas:

```
npm start
```

Se preferir (ou se o projeto não tiver `package.json`), também pode apontar direto para o executável:

```
C:\Program Files\nodejs\node.exe server.js
```

**Se algum caminho do comando tiver espaço** (como `C:\Program Files\...`), coloque aquela parte entre aspas — sem aspas, o espaço é interpretado como separador entre o programa e os argumentos e o caminho quebra:

```
"C:\Program Files\nodejs\node.exe" server.js
```

Em qualquer um dos casos, lembre de preencher **"Comandos de instalação"** com `npm install` (e `npm run build`, se o projeto precisar) — eles rodam uma vez antes do primeiro start.

Se der erro em qualquer passo da aprovação (incluindo falha ao criar/iniciar o serviço Windows), **nada fica pela metade**: a solicitação volta para `pending`, nenhum sistema é cadastrado, e o admin pode ajustar o que for preciso e aprovar de novo — se já existir um serviço de uma tentativa anterior com o mesmo nome, o Geploy remove e recria sozinho. Rejeitar remove a pasta clonada e não cria nada.

**Removendo um sistema**: ao excluir um sistema cadastrado como Serviço Windows (tela Sistemas), o Geploy também para e remove o serviço NSSM correspondente no servidor — não fica um serviço órfão ocupando o nome para um próximo deploy. Site IIS não é removido automaticamente (precisa ser apagado manualmente no IIS Manager/appcmd).

## Atualizando/reiniciando um sistema via API (automação)

Cada sistema pode ter um **token de API** próprio — no card do sistema (tela principal), botão "Gerar token de API (automação)". Serve para um script ou agente do próprio dono (ex.: outro Claude Code) disparar as mesmas ações do botão "Atualizar"/"Reiniciar", sem precisar logar na tela:

```
POST /api/trigger/<id do sistema>/update
POST /api/trigger/<id do sistema>/restart
GET  /api/trigger/<id do sistema>/status
```

Com o header `Authorization: Bearer <token>`. O token é mostrado **uma única vez**, no momento em que é gerado — só o hash dele fica salvo no banco (igual senha), então não tem como recuperar depois, só gerar um novo (o que invalida o anterior) ou remover.

Pontos importantes de segurança:
- O token é **específico de um sistema** — não dá pra usar o token de um sistema pra mexer em outro.
- A atualização por API segue **exatamente a mesma regra do botão para um usuário comum**: se a análise de risco encontrar algo suspeito no que seria trazido do repositório, a atualização não é aplicada na hora — vira uma solicitação pendente em **Aprovações**, esperando um admin decidir, igual aconteceria clicando no botão. Isso vale mesmo que o dono do sistema seja administrador — automação desatendida nunca pula essa checagem.
- Toda ação via token fica registrada na auditoria do sistema, marcada como "via token de API".

## Editando arquivos do sistema

O link **Arquivos** no card abre um navegador da pasta do sistema com editor de texto (para ajustar `.env`, configs etc.). Dono e admins podem usar, cada um só nos sistemas que acessa.

- Só enxerga/edita dentro da pasta cadastrada do sistema: `..`, caminhos absolutos, atalhos/junctions que apontam para fora, nomes curtos 8.3 e streams NTFS são bloqueados (validação em `server/src/services/fileManager.js`).
- `.git` e `node_modules` ficam ocultos e inacessíveis. Só arquivos de texto de até 1 MB; binários não abrem.
- Cada salvamento guarda a versão anterior (últimas 20 por arquivo, em `data/file-backups/`, fora da pasta do sistema) e aparece em "Versões anteriores" no editor. Carregar uma versão antiga só preenche o editor; vale quando salvar.
- Preserva as quebras de linha originais (CRLF/LF) e recusa salvar se o arquivo mudou no disco depois de aberto.
- A auditoria registra quem editou qual arquivo, nunca o conteúdo (pode ter segredos).
- Editar o `.env` não reinicia o sistema: a mudança só vale depois de reiniciar o serviço.
- **Upload de arquivos**: botão "Enviar arquivo" ou arrastar e soltar, na pasta aberta. Útil para arquivos que não vêm do GitHub (banco de dados, `.env` pronto). Streaming direto pro disco (sem limite de memória), com barra de progresso; limite de tamanho configurável via `MAX_UPLOAD_MB` no `.env` (padrão 500 MB). Se já existir um arquivo com o mesmo nome, pede confirmação antes de substituir — e a versão antiga também vira backup.
- **Baixar e excluir**: ícones de baixar e excluir aparecem ao passar o mouse sobre cada arquivo da lista (e na barra do editor, quando o arquivo está aberto). Baixar funciona para qualquer tipo/tamanho de arquivo (não passa pelas restrições do editor). Excluir só vale para arquivos — pastas inteiras não podem ser apagadas pelo painel — e guarda uma cópia em backup antes, igual ao editor.

## Atualizando um sistema (como dono)

Ao clicar em **Atualizar** no card do sistema, o Geploy primeiro faz um `git fetch` + `diff` (sem alterar nada ainda) e mostra: o que vai mudar (diff/arquivos) e os comandos pós-atualização já configurados pelo admin (se houver) — o dono pode **ajustá-los só para aquela execução** (não altera o cadastro permanente).

Esse diff passa por um **scanner de padrões de risco** (sem IA, só regex — `services/riskScan.js`): comando destrutivo de arquivos, execução dinâmica de código (`eval`, `Invoke-Expression`...), download+execução remota, segredo/credencial hardcoded, desativação de TLS, possível exfiltração de env vars, shell reverso, controle de outro serviço do Windows, API aberta para qualquer origem (CORS `*`), envio de dados para canais comuns de exfiltração (webhook.site, ngrok, Discord, Telegram...), persistência (chave Run, cron), captura de teclado, arquivo de segredo/chave sendo versionado (`.env`, `.pem`, `.pfx`...) e **remoção** de checagem de autenticação/permissão. É uma rede de segurança por padrões conhecidos: não substitui revisão de código e não pega, por exemplo, uma rota nova sem login ou uma falha de lógica.

- **Sem achados, ou quem clica é admin**: o botão aplica na hora (`git pull` + comandos pós-atualização).
- **Com achados e quem clica é um usuário comum (não admin)**: o botão vira **"Enviar para aprovação"** — nada é aplicado; cria-se uma solicitação pendente (tela **Aprovações**, só admin) com o diff completo e os achados. Um admin aprova (aplica de verdade, com os mesmos comandos salvos no pedido) ou rejeita (nada muda no código).

Tudo — pedido, aprovação, rejeição e aplicação — fica registrado na auditoria.

## Segurança — pontos importantes

- Toda rota de ação (`/api/systems/:id/...`) carrega o sistema pelo `id` e confere no banco se o usuário logado é o dono (ou admin) antes de executar qualquer coisa — **nenhum path ou nome de serviço vem do cliente**.
- Comandos de git/controle de processo são sempre executados com `execFile` e argumentos fixos (nunca `exec`/shell), evitando injeção de comando.
- Os **comandos pós-atualização** são a exceção consciente a essa regra: rodam via `cmd.exe /c` porque precisam suportar coisas como `npm install`. O valor base vem do cadastro do admin, mas o dono do sistema pode editá-lo por execução — ou seja, qualquer dono de sistema pode rodar comandos arbitrários no servidor com os privilégios da conta do Geploy, só que a partir da pasta do próprio sistema dele. Leve isso em conta ao decidir as permissões da conta de serviço (seção acima).
- Tokens de git ficam criptografados (AES-256-GCM) no banco, nunca em texto puro.
- Troque `JWT_SECRET`, `GEPLOY_MASTER_KEY` e a senha do admin padrão antes de expor a ferramenta para os demais usuários.
