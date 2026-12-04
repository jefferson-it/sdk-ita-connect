# Aplicação demonstrativa independente

Somente para uma API local descartável. Compile o SDK, configure as variáveis de ambiente do aplicativo de teste (Client ID, Client Secret e ITA_CONNECT_URL) e execute:

```sh
node examples/demo/server.mjs
```

Abra http://127.0.0.1:3101. O servidor local usa o SDK, mantém o segredo e o token no backend e renderiza feed, regras, detalhes, wiki e comentários. O exemplo exige os quatro escopos de leitura e uma instalação aprovada. A expiração normal é tratada pela fonte de tokens; 401 e 429 são exibidos sem ocultar revogação ou limite. Não hospedar este exemplo publicamente: ele não tem sessão própria nem controle de acesso externo. 

## OAuth e escrita delegada

Configure um cliente local com redirect URI exata http://127.0.0.1:3102/callback, instalação aprovada e todos os escopos solicitados pelo exemplo. Compile o SDK e execute `node examples/demo/oauth.mjs`. Abra http://127.0.0.1:3102. O exemplo usa sessão em memória, PKCE, validação do ID token, refresh rotativo, formulário com CSRF e ações explícitas. Não hospede publicamente; apenas dados descartáveis.

## Demonstração delegada (P1)

Configure um cliente de teste, aprove a instalação com os escopos exibidos em oauth-demo.mjs e registre exatamente http://127.0.0.1:3101/oauth/callback. Configure ITA_CONNECT_CLIENT_ID, ITA_CONNECT_URL e, somente para cliente confidencial, ITA_CONNECT_CLIENT_SECRET no servidor. Execute npm run demo na raiz do SDK. A demo usa sessão em memória, login no ITA, feed/wiki, ingresso, publicações, comentários, curtidas e revogação. Não é um servidor de produção.
