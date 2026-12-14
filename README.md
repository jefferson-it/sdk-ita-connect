# sdk-ita-connect (experimental)

Cliente REST TypeScript/JavaScript do ITA Connect. Não é o SDK de bots. Pacote experimental para integração externa.

```sh
npm install
npm test
```

No backend confidencial:

```ts
import { ITAConnect } from 'sdk-ita-connect';
import { clientCredentials } from 'sdk-ita-connect/server';

const tokens = clientCredentials({
  clientId: process.env.ITA_CONNECT_CLIENT_ID!,
  clientSecret: process.env.ITA_CONNECT_CLIENT_SECRET!,
  scopes: ['community:read', 'posts:read', 'wiki:read', 'comments:read'],
});
const ita = new ITAConnect({ accessToken: tokens.accessToken });
const page = await ita.posts.list({ limit: 20 });
```

A fonte de tokens reusa um token não expirado e deduplica trocas concorrentes. Em erro 401, não tente contornar revogação; invalide a fonte de token e solicite revisão da integração. Em 429 respeite Retry-After. Por padrão, o cliente não faz retries automáticos nem segue redirecionamentos. readRetries (0–2) permite repetir exclusivamente GET em respostas 502/503/504 sem Retry-After. Cancelamento por AbortSignal. Nunca compartilhe Client Secret ou token de serviço com React, Expo, browser ou usuário final: use seu backend como intermediário, com controle de sessão, autorização e quotas próprios.

Contrato: [OpenAPI](openapi.json). A cópia versionada acompanha o SDK; a fonte de verdade é o contrato da API no repositório ita-app (`docs/backend/connect/openapi.json`). Atualize esta cópia quando o contrato mudar.

A autenticação delegada e as interações já possuem implementação experimental. Não foram homologadas para produção.

## OAuth delegado (P1)

Importe ITAOAuth e delegatedTokenSource. Crie ITAOAuth com clientId, issuer e redirectURI exata. Chame authorize(scopes), preserve o objeto retornado de forma segura durante o redirecionamento e use exchange(callbackURL, request) no retorno. delegatedTokenSource(oauth, tokens) fornece accessToken ao ITAConnect. Cada escrita recebe {idempotencyKey} estável para a operação. Métodos posts.create/edit/delete/react/report, comments.create/edit/delete e community.join exigem consentimento. Consulte examples/demo/oauth.mjs. Em React Native, forneça uma implementação WebCrypto compatível; use navegador do sistema, callback HTTPS verificado e armazenamento seguro. Não embuta segredo no APK ou SPA.

## Exemplos

[Node](examples/node.mjs), [TypeScript](examples/typescript.ts), [React](examples/react/README.md), [Expo](examples/expo/README.md), [backend próprio e demo](examples/demo/README.md).

### Documentos estruturados

Com o escopo autorizado `posts:write`, aplicativos podem criar blogs com
`posts.create({title, post_type: 'blog', document}, options)` e editar seus
próprios blogs com `posts.update(uuid, {document, base_updated_at}, options)`.
O documento tipado é serializado pelo SDK. Use o `updated_at` retornado
pelo servidor como revisão base; em conflito, recarregue e reconcilie.
O AST delegado é restrito a nós e marcas seguros; referências privadas,
mídias e dados internos de RPG não são liberados pelo escopo.

### Linked identities (ITA 4.1)
Opt in using `oauth.authorize(scopes, { multiIdentity: true })`. After callback, call `oauth.exchangeIdentities(callbackURL, request)`, which verifies each ID token independently and returns separate token/identity pairs. Store and revoke each pair by its verified subject. Do not merge credentials. The server must support this extension; ordinary OAuth remains unchanged.
