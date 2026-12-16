const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = p => fs.readFileSync(p, 'utf8');
const js = h => h.match(/<script>([\s\S]*?)<\/script>/)[1];
test('server syntax', () => new vm.Script(read('server.js')));
for (const file of ['public/index.html','demo/index.html']) {
  test(file + ' syntax', () => new vm.Script(js(read(file))));
  test(file + ' output buttons', () => assert.deepEqual([...read(file).matchAll(/<button[^>]*data-video-out="(\d+)"/g)].map(x=>x[1]), ['1','2','3','4','9001']));
}
test('demo has no network transport', () => assert.doesNotMatch(js(read('demo/index.html')), /new WebSocket|fetch\s*\(|XMLHttpRequest|sendBeacon/));
test('server defaults to loopback and requires explicit switcher address', () => {const s=read('server.js'); assert.match(s,/WEB_HOST \|\| '127\.0\.0\.1'/); assert.match(s,/const ATEM_IP = process\.env\.ATEM_IP;/);});

test('backend limits Video Out to displayed controls',()=>assert.match(read('server.js'),/const ALLOWED_VIDEO_OUT = new Set\(\[1, 2, 3, 4, 9001\]\)/));
test('socket handler rechecks policy and bounds traffic',()=>{const s=read('server.js');assert.match(s,/socket\.isAuthorized = \(\) => validateOrigin\(request\)/);assert.match(s,/if \(!socket\.isAuthorized\(\)\) \{ socket\.terminate\(\); return; \}/);assert.match(s,/wss\.clients\.size >= MAX_WS_CLIENTS/);assert.match(s,/\+\+socket\.messageWindowCount > MAX_MESSAGES_PER_SECOND/);});
