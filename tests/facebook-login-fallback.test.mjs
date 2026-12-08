import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchMetadata} from '../lib/metadata.mjs';
test('Facebook login-page description is not saved as a caption',async()=>{
 const old=globalThis.fetch;
 globalThis.fetch=async()=>new Response('<meta property="og:description" content="Log in to Facebook to start sharing and connecting with your friends, family and people you know.">',{status:200});
 try{const result=await fetchMetadata({platform:'facebook',media_type:'post',canonical_url:'https://www.facebook.com/share/p/example/',url:'https://www.facebook.com/share/p/example/'});assert.equal(result.post_text,undefined);}finally{globalThis.fetch=old}
});
