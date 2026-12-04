import { ITAConnect } from '../dist/index.js';
import { clientCredentials } from '../dist/server.js';

const { ITA_CONNECT_CLIENT_ID, ITA_CONNECT_CLIENT_SECRET, ITA_CONNECT_URL } = process.env;
if (!ITA_CONNECT_CLIENT_ID || !ITA_CONNECT_CLIENT_SECRET) throw new Error('Configure test client credentials on the server.');
const tokenSource = clientCredentials({
  clientId: ITA_CONNECT_CLIENT_ID, clientSecret: ITA_CONNECT_CLIENT_SECRET,
  baseURL: ITA_CONNECT_URL, scopes: ['posts:read'],
});
const ita = new ITAConnect({ accessToken: tokenSource.accessToken, baseURL: ITA_CONNECT_URL });
for await (const post of ita.paginate(options => ita.posts.list(options), { limit: 20 })) {
  console.log(post.title);
}
