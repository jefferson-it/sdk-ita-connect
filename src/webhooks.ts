/** Server-side receiver. Verify the ORIGINAL bytes before parsing or persisting. */
export type WebhookEventName = 'post.created'|'post.updated'|'post.deleted'|'comment.created'|'comment.deleted'|'community.updated';
export interface WebhookEvent { event_id:string; event:WebhookEventName; resource_uuid:string; community_uuid:string; post_uuid:string }
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const names:ReadonlySet<string>=new Set(['post.created','post.updated','post.deleted','comment.created','comment.deleted','community.updated']);
const encoder=new TextEncoder();

export async function verifyWebhook(raw: Uint8Array<ArrayBuffer>, headers: Headers, secret: string, options: {now?:number;crypto?:Crypto}={}):Promise<WebhookEvent>{
  const timestamp=headers.get('X-ITA-Timestamp')??'';
  const signature=headers.get('X-ITA-Signature')??'';
  const eventId=headers.get('X-ITA-Event-ID')??'';
  if(raw.length>8192||!/^\d{10}$/.test(timestamp)||!/^sha256=[a-f0-9]{64}$/.test(signature)||!uuid.test(eventId)||!secret)throw new Error('invalid_webhook');
  const now=options.now??Date.now();
  if(Math.abs(Math.floor(now/1000)-Number(timestamp))>300)throw new Error('stale_webhook');
  const crypto=options.crypto??globalThis.crypto;
  if(!crypto?.subtle)throw new Error('web_crypto_required');
  const prefix=encoder.encode(timestamp+'.');
  const signed=new Uint8Array(prefix.length+raw.length);signed.set(prefix);signed.set(raw,prefix.length);
  const mac=Uint8Array.from(signature.slice(7).match(/../g)??[],v=>parseInt(v,16));
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('HMAC',key,mac,signed))throw new Error('invalid_signature');
  const event=JSON.parse(new TextDecoder().decode(raw)) as Partial<WebhookEvent>;
  if(!event||typeof event!=='object'||event.event_id!==eventId||typeof event.event!=='string'||!names.has(event.event)||
    typeof event.resource_uuid!=='string'||!uuid.test(event.resource_uuid)||typeof event.community_uuid!=='string'||!uuid.test(event.community_uuid)||
    typeof event.post_uuid!=='string'||(event.post_uuid!==''&&!uuid.test(event.post_uuid)))throw new Error('invalid_event');
  // Return an allowlisted projection; callers must deduplicate event_id in
  // the same durable transaction as their own mutation.
  return {event_id:event.event_id,event:event.event as WebhookEventName,resource_uuid:event.resource_uuid,community_uuid:event.community_uuid,post_uuid:event.post_uuid};
}
