import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {verifyWebhook} from '../dist/webhooks.js';

test('verifies original bytes, rejects tampering, expired timestamp and mismatched event id',async()=>{
 const secret='ita_hook_example_synthetic';
 const event={event_id:randomUUID(),event:'comment.created',resource_uuid:randomUUID(),community_uuid:randomUUID(),post_uuid:randomUUID()};
 const raw=new TextEncoder().encode(JSON.stringify(event));
 const timestamp=String(Math.floor(Date.now()/1000));
 const headers=new Headers({'X-ITA-Timestamp':timestamp,'X-ITA-Event-ID':event.event_id,'X-ITA-Signature':'sha256='+createHmac('sha256',secret).update(timestamp+'.').update(raw).digest('hex')});
 assert.deepEqual(await verifyWebhook(raw,headers,secret),event);
 await assert.rejects(verifyWebhook(raw,headers,'incorrect'));
 await assert.rejects(verifyWebhook(raw,headers,secret,{now:Date.now()+301000}));
 const tampered=new Uint8Array(raw);tampered[2]^=1;
 await assert.rejects(verifyWebhook(tampered,headers,secret));
 headers.set('X-ITA-Event-ID',randomUUID());
 await assert.rejects(verifyWebhook(raw,headers,secret));
});
