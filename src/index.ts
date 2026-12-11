export type Scope = 'openid' | 'profile' | 'offline_access' | 'community:read' | 'posts:read' | 'comments:read' | 'wiki:read' | 'community:join' | 'posts:write' | 'comments:write' | 'reactions:write' | 'reports:write';
export interface Community {
  uuid: string; slug: string; name: string; description: string; about: string;
  photo_url: string; banner_url: string; guidelines: string;
}
export interface Publication {
  uuid: string; type: 'blog' | 'note' | 'wiki' | 'photo' | 'video';
  title: string; summary: string; published_at: string; updated_at?: string; author_username: string;
}
export interface PublicationDetail extends Publication { body: string }
export interface EditorNode {
  type: 'doc' | 'paragraph' | 'heading' | 'blockquote' | 'bulletList' | 'orderedList' | 'listItem' | 'codeBlock' | 'text' | 'hardBreak' | 'table' | 'tableRow' | 'tableCell' | 'tabs' | 'tabPanel';
  text?: string;
  attrs?: {level?:number; text_align?:'left'|'center'|'right'|'justify'; direction?:'ltr'|'rtl'; presentation?:'info'|'tip'|'warning'|'danger'|'collapse'; label?:string; header?:boolean};
  marks?: {type:'bold'|'italic'|'underline'|'strike'|'code'|'spoiler'|'quote'|'textStyle'|'highlight'; attrs?:{color:string}}[];
  content?: EditorNode[];
}
export type CreatePostInput = {title?:string;body:string} | {title:string;document:EditorNode;post_type:'blog'};
export type EditPostInput = {title?:string;body:string} | {title?:string;document:EditorNode;base_updated_at:string};
function postPayload(input: CreatePostInput | EditPostInput) {
  return 'document' in input ? {...input,document:JSON.stringify(input.document)} : input;
}
export interface Comment {
  uuid: string; parent_uuid: string | null; content: string; created_at: string; author_username: string;
}
export interface Page<T> { items: T[]; next_cursor: string }
export interface UserInfo { sub: string; preferred_username?: string }
export interface WriteOptions { idempotencyKey: string; signal?: AbortSignal }
export interface WriteResult {
  ok: true; uuid?: string; post_uuid?: string; comment_uuid?: string;
  status?: string; liked?: boolean; liked_by_me?: boolean; count?: number;
  created?: boolean; updated?: boolean; deleted?: boolean;
}
export interface PageOptions { cursor?: string; limit?: number; signal?: AbortSignal }
export type TokenSource = string | (() => string | Promise<string>);
export interface ConnectOptions {
  accessToken: TokenSource; baseURL?: string; fetch?: typeof globalThis.fetch; readRetries?: 0 | 1 | 2;
}
export class ConnectError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly retryAfter?: number) {
    super(code);
    this.name = 'ConnectError';
  }
}
const defaultBaseURL = 'https://api.itaapps.tech/api/connect/v1';

export function validateBaseURL(raw = defaultBaseURL): string {
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) throw new Error('invalid_base_url');
  return url.toString().replace(/\/+$/, '');
}

export async function responseJSON<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const code = typeof body === 'object' && body !== null && 'error' in body &&
      typeof body.error === 'string' ? body.error : 'http_error';
    const retry = response.headers.get('Retry-After');
    const retryAfter = retry && /^\d+$/.test(retry) ? Number(retry) : undefined;
    throw new ConnectError(response.status, code, retryAfter);
  }
  return response.json() as Promise<T>;
}

function resourceID(id: string): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new Error('invalid_id');
  return id;
}

function abortableDelay(ms:number,signal?:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new Error('request_aborted'));return;}
    const abort=()=>{clearTimeout(timer);reject(new Error('request_aborted'));};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
    signal?.addEventListener('abort',abort,{once:true});
  });
}

export class ITAConnect {
  private readonly base: string;
  private readonly requestFetch: typeof globalThis.fetch;
  constructor(private readonly options: ConnectOptions) {
    this.base = validateBaseURL(options.baseURL);
    this.requestFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }
  private async get<T>(path: string, options: PageOptions = {}): Promise<T> {
    const token = typeof this.options.accessToken === 'function'
      ? await this.options.accessToken() : this.options.accessToken;
    if (!token) throw new Error('missing_access_token');
    const url = new URL(this.base + path);
    if (options.limit !== undefined) {
      if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 50) throw new Error('invalid_limit');
      url.searchParams.set('limit', String(options.limit));
    }
    if (options.cursor) url.searchParams.set('cursor', options.cursor);
    const retries=this.options.readRetries??0;
    if(!Number.isInteger(retries)||retries<0||retries>2)throw new Error('invalid_retry_count');
    for(let attempt=0;;attempt++){
      const response = await this.requestFetch(url, {
        method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
        signal:options.signal,credentials:'omit',redirect:'error',cache:'no-store',
      });
      // Only retry safe reads on short-lived upstream errors. Never retry
      // authentication, permission, rate-limit or mutation failures.
      if(attempt>=retries||![502,503,504].includes(response.status)||response.headers.has('Retry-After'))return responseJSON<T>(response);
      await response.body?.cancel().catch(()=>undefined);
      await abortableDelay(200*(attempt+1),options.signal);
    }
  }
  private async write(path: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown, options: WriteOptions): Promise<WriteResult> {
    if (!options || options.idempotencyKey.length < 16 || options.idempotencyKey.length > 128) throw new Error('invalid_idempotency_key');
    const token = typeof this.options.accessToken === 'function' ? await this.options.accessToken() : this.options.accessToken;
    if (!token) throw new Error('missing_access_token');
    const response = await this.requestFetch(this.base + path, {
      method, body: JSON.stringify(body), headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': options.idempotencyKey },
      signal: options.signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
    });
    return responseJSON<WriteResult>(response);
  }
  userinfo(signal?: AbortSignal) { return this.get<UserInfo>('/userinfo', {signal}); }
  readonly community = {
    get: (signal?: AbortSignal) => this.get<Community>('/community', { signal }),
    featured: (signal?: AbortSignal) => this.get<{ items: Publication[] }>('/community/featured', { signal }),
    join: (options: WriteOptions) => this.write('/community/join','POST',{},options),
  };
  readonly posts = {
    list: (options?: PageOptions) => this.get<Page<Publication>>('/posts', options),
    get: (id: string, signal?: AbortSignal) => this.get<PublicationDetail>('/posts/' + resourceID(id), { signal }),
    update:(id:string,input:EditPostInput,options:WriteOptions)=>this.write('/posts/'+resourceID(id),'PATCH',postPayload(input),options),
    create: (data: CreatePostInput, options:WriteOptions) => this.write('/posts','POST',postPayload(data),options),
    edit: (id:string,data:EditPostInput,options:WriteOptions)=>this.write('/posts/'+resourceID(id),'PATCH',postPayload(data),options),
    delete: (id:string,options:WriteOptions)=>this.write('/posts/'+resourceID(id),'DELETE',{},options),
    react: (id:string,options:WriteOptions)=>this.write('/posts/'+resourceID(id)+'/reaction','POST',{},options),
    report: (id:string,data:{category:string;description:string},options:WriteOptions)=>this.write('/posts/'+resourceID(id)+'/report','POST',data,options),
  };
  readonly wiki = {
    list: (options?: PageOptions) => this.get<Page<Publication>>('/wiki', options),
    get: (id: string, signal?: AbortSignal) => this.get<PublicationDetail>('/wiki/' + resourceID(id), { signal }),
  };
  readonly comments = {
    list: (id: string, options?: PageOptions) => this.get<Page<Comment>>('/posts/' + resourceID(id) + '/comments', options),
    update:(id:string,comment:string,content:string,options:WriteOptions)=>this.write('/posts/'+resourceID(id)+'/comments/'+resourceID(comment),'PATCH',{content},options),
    create: (post:string,data:{content:string;parent_uuid?:string},options:WriteOptions)=>this.write('/posts/'+resourceID(post)+'/comments','POST',data,options),
    edit: (post:string,id:string,data:{content:string},options:WriteOptions)=>this.write('/posts/'+resourceID(post)+'/comments/'+resourceID(id),'PATCH',data,options),
    delete: (post:string,id:string,options:WriteOptions)=>this.write('/posts/'+resourceID(post)+'/comments/'+resourceID(id),'DELETE',{},options),
  };
  async *paginate<T>(load: (options: PageOptions) => Promise<Page<T>>, options: PageOptions = {}): AsyncGenerator<T> {
    let cursor = options.cursor;
    do {
      const page = await load({ ...options, cursor });
      for (const item of page.items) yield item;
      if (page.next_cursor && page.next_cursor === cursor) throw new Error('repeated_cursor');
      cursor = page.next_cursor;
    } while (cursor);
  }
}


export { ITAOAuth, delegatedTokenSource } from "./oauth.js";
export type { OAuthOptions, OAuthScope, OAuthTokens, AuthorizationRequest, Identity } from "./oauth.js";
