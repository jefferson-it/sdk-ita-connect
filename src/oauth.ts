import { responseJSON, validateBaseURL, type Scope } from './index.js';

export type OAuthScope=Scope|'openid'|'profile'|'offline_access'|'community:join'|'posts:write'|'comments:write'|'reactions:write'|'reports:write';
export interface OAuthOptions {
 clientId:string; redirectURI:string; issuer?:string; resource?:string; clientSecret?:string;
 fetch?:typeof globalThis.fetch; crypto?:Crypto;
}
export interface AuthorizationRequest { url:string; state:string; nonce:string; verifier:string; redirectURI:string; createdAt:number; multiIdentity?:boolean }
export interface OAuthTokens { access_token:string; token_type:'Bearer'; expires_in:number; scope:string; refresh_token?:string; id_token?:string }
export interface Identity { iss:string; sub:string; aud:string|string[]; iat:number; exp:number; nonce:string; at_hash:string }
const encoder=new TextEncoder();
const decoder=new TextDecoder();
const b64url=(data:Uint8Array)=>btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function unbase64(value:string):Uint8Array<ArrayBuffer>{
 if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid_base64url');
 return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)),c=>c.charCodeAt(0));
}
function jsonPart(value:string):Record<string,unknown>{
 const decoded:unknown=JSON.parse(decoder.decode(unbase64(value)));
 if(typeof decoded!=='object'||decoded===null||Array.isArray(decoded))throw new Error('invalid_jwt');
 return decoded as Record<string,unknown>;
}
function callbackURL(value:string):URL{
 const url=new URL(value);
 if(url.username||url.password||url.hash||!(url.protocol==='https:'||(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))throw new Error('invalid_redirect_uri');
 return url;
}
export class ITAOAuth {
 readonly issuer:string;
 private readonly requestFetch:typeof globalThis.fetch;
 private readonly crypto:Crypto;
 constructor(private readonly options:OAuthOptions){
  this.issuer=validateBaseURL(options.issuer);
  callbackURL(options.redirectURI);
  if(options.clientSecret&&typeof window!=='undefined'&&typeof document!=='undefined')throw new Error('server_only');
  this.requestFetch=options.fetch??globalThis.fetch.bind(globalThis);
  this.crypto=options.crypto??globalThis.crypto;
  if(!this.crypto?.subtle)throw new Error('web_crypto_required');
 }
 private random(){return b64url(this.crypto.getRandomValues(new Uint8Array(32)));}
 async authorize(scopes:OAuthScope[], options:{multiIdentity?:boolean}={}):Promise<AuthorizationRequest>{
  const state=this.random(),nonce=this.random(),verifier=this.random();
  const challenge=b64url(new Uint8Array(await this.crypto.subtle.digest('SHA-256',encoder.encode(verifier))));
  const url=new URL(this.issuer+'/authorize');
  const values:Record<string,string>={client_id:this.options.clientId,redirect_uri:this.options.redirectURI,response_type:'code',scope:[...new Set(['openid',...scopes])].join(' '),state,nonce,code_challenge:challenge,code_challenge_method:'S256'};
  if(this.options.resource)values.resource=this.options.resource;
  if(options.multiIdentity)values.ita_multi_identity='1';
  for(const [key,value] of Object.entries(values))url.searchParams.set(key,value);
  return {url:url.toString(),state,nonce,verifier,redirectURI:this.options.redirectURI,createdAt:Date.now(),multiIdentity:options.multiIdentity===true};
 }
 private async form(path:string,body:URLSearchParams,signal?:AbortSignal):Promise<Response>{
  const headers:Record<string,string>={'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'};
  if(this.options.clientSecret)headers.Authorization='Basic '+btoa(this.options.clientId+':'+this.options.clientSecret);
  else body.set('client_id',this.options.clientId);
  return this.requestFetch(this.issuer+path,{method:'POST',headers,body,credentials:'omit',redirect:'error',cache:'no-store',signal});
 }
 private callbackCodes(callback:string,request:AuthorizationRequest):string[]{
  const url=callbackURL(callback),expected=callbackURL(this.options.redirectURI);
  if(Date.now()-request.createdAt>600000||request.createdAt>Date.now()||request.redirectURI!==this.options.redirectURI||url.origin!==expected.origin||url.pathname!==expected.pathname||url.searchParams.getAll('state').length!==1||url.searchParams.get('state')!==request.state||url.searchParams.getAll('iss').length!==1||url.searchParams.get('iss')!==this.issuer)throw new Error('invalid_oauth_callback');
  for(const [key,value] of expected.searchParams)if(url.searchParams.get(key)!==value)throw new Error('invalid_oauth_callback');
  const error=url.searchParams.get('error');if(error)throw new Error(error);
  const code=url.searchParams.get('code');if(!code||url.searchParams.getAll('code').length!==1)throw new Error('missing_code');
  const extra=url.searchParams.getAll('ita_additional_codes');
  if(extra.length>1 || (extra.length&&!request.multiIdentity))throw new Error('invalid_multi_identity_callback');
  const codes:unknown=extra.length?JSON.parse(extra[0]!):[];
  if(!Array.isArray(codes)||codes.length>2||codes.some(c=>typeof c!=='string'||!c||c.length>512)||new Set([code,...codes]).size!==codes.length+1)throw new Error('invalid_multi_identity_callback');
  return [code,...codes] as string[];
 }
 async exchange(callback:string,request:AuthorizationRequest,signal?:AbortSignal):Promise<{tokens:OAuthTokens;identity:Identity}>{
  if(request.multiIdentity)throw new Error('use_exchange_identities');
  return this.exchangeCode(this.callbackCodes(callback,request)[0]!,request,signal);
 }
 async exchangeIdentities(callback:string,request:AuthorizationRequest,signal?:AbortSignal):Promise<{tokens:OAuthTokens;identity:Identity}[]>{
  if(!request.multiIdentity)throw new Error('multi_identity_not_requested');
  const codes=this.callbackCodes(callback,request);
  const results:{tokens:OAuthTokens;identity:Identity}[]=[];
  const subjects=new Set<string>();
  try{
   for(const code of codes){
    const result=await this.exchangeCode(code,request,signal);
    results.push(result);
    if(subjects.has(result.identity.sub))throw new Error('duplicate_identity');
    subjects.add(result.identity.sub);
   }
   return results;
  }catch(error){
   await Promise.allSettled(results.map(r=>this.revoke(r.tokens.refresh_token??r.tokens.access_token)));
   throw error;
  }
 }
 private async exchangeCode(code:string,request:AuthorizationRequest,signal?:AbortSignal):Promise<{tokens:OAuthTokens;identity:Identity}>{
  const body=new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:request.redirectURI,code_verifier:request.verifier});
  if(this.options.resource)body.set('resource',this.options.resource);
  const tokens=await responseJSON<OAuthTokens>(await this.form('/token',body,signal));
  if(!tokens.id_token||!tokens.access_token)throw new Error('invalid_token_response');
  return {tokens,identity:await this.verifyIDToken(tokens.id_token,request.nonce,tokens.access_token,signal)};
 }
 async verifyIDToken(raw:string,nonce:string,accessToken:string,signal?:AbortSignal):Promise<Identity>{
  if(raw.length>16384)throw new Error('invalid_id_token');
  const parts=raw.split('.');if(parts.length!==3)throw new Error('invalid_id_token');
  const [headerPart,payloadPart,signature]=parts as [string,string,string];
  const header=jsonPart(headerPart),claims=jsonPart(payloadPart);
  if(header.alg!=='RS256'||typeof header.kid!=='string'||header.crit!==undefined)throw new Error('invalid_jwt_header');
  const jwks=await responseJSON<{keys:(JsonWebKey&{kid?:string;alg?:string;use?:string})[]}>(await this.requestFetch(this.issuer+'/jwks',{signal,credentials:'omit',redirect:'error',cache:'no-store'}));
  const key=jwks.keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&k.alg==='RS256'&&k.use==='sig');
  if(!key)throw new Error('unknown_signing_key');
  const cryptoKey=await this.crypto.subtle.importKey('jwk',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!await this.crypto.subtle.verify('RSASSA-PKCS1-v1_5',cryptoKey,unbase64(signature),encoder.encode(headerPart+'.'+payloadPart)))throw new Error('invalid_signature');
  const now=Math.floor(Date.now()/1000);
  const aud=claims.aud;
  if(claims.iss!==this.issuer||typeof claims.sub!=='string'||!claims.sub||!(aud===this.options.clientId||Array.isArray(aud)&&aud.length===1&&aud[0]===this.options.clientId)||typeof claims.exp!=='number'||claims.exp<=now||typeof claims.iat!=='number'||claims.iat>now+60||claims.exp-claims.iat>600||(typeof claims.nbf==='number'&&claims.nbf>now)||claims.nonce!==nonce)throw new Error('invalid_id_token_claims');
  const digest=new Uint8Array(await this.crypto.subtle.digest('SHA-256',encoder.encode(accessToken)));
  if(claims.at_hash!==b64url(digest.slice(0,16)))throw new Error('invalid_access_token_hash');
  return claims as unknown as Identity;
 }
 async refresh(refreshToken:string,signal?:AbortSignal):Promise<OAuthTokens>{
  const body=new URLSearchParams({grant_type:'refresh_token',refresh_token:refreshToken});
  if(this.options.resource)body.set('resource',this.options.resource);
  return responseJSON<OAuthTokens>(await this.form('/token',body,signal));
 }
 async revoke(token:string,signal?:AbortSignal):Promise<void>{
  const response=await this.form('/revoke',new URLSearchParams({token}),signal);
  if(!response.ok)await responseJSON(response);
 }
}
export function delegatedTokenSource(oauth:ITAOAuth,initial:OAuthTokens,onRotate?:(tokens:OAuthTokens)=>void|Promise<void>){
 let current:OAuthTokens|undefined=initial;
 let expires=Date.now()+initial.expires_in*1000;
 let pending:Promise<string>|undefined;
 return {
  async accessToken():Promise<string>{
   if(!current)throw new Error('reauthorization_required');
   if(Date.now()<expires-30000)return current.access_token;
   if(!current.refresh_token)throw new Error('reauthorization_required');
   if(!pending){
    const refresh=current.refresh_token;
    pending=oauth.refresh(refresh).then(async tokens=>{current=tokens;expires=Date.now()+tokens.expires_in*1000;await onRotate?.(tokens);return tokens.access_token;}).catch(error=>{current=undefined;throw error;}).finally(()=>{pending=undefined;});
   }
   return pending;
  },
  async revoke(){if(pending)await pending.catch(()=>undefined);const token=current?.refresh_token??current?.access_token;current=undefined;if(token)await oauth.revoke(token);},
  invalidate(){current=undefined;expires=0;},
 };
}
