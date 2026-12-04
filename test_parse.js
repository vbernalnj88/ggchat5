// Integration test: loads the real content-script.js in a jsdom window and
// verifies it parses the new gooning.games chat DOM (previously 0 messages).
const fs = require('fs');
const { JSDOM } = require('jsdom');

const dom = new JSDOM(`<!doctype html><html><body>${fs.readFileSync('/workspace/sample_chat.html', 'utf8')}</body></html>`, {
  url: 'https://gooning.games/play/wankbattle/0297a06e-6601-4227-8182-0556e53b3954',
  runScripts: 'outside-only',
});
const win = dom.window;

// Stub fetch so syncNow "succeeds" against the fake local server
let postedPayload = null;
win.fetch = async (url, opts) => {
  postedPayload = JSON.parse(opts.body);
  return { ok: true, json: async () => ({ userCount: new Set(postedPayload.messages.filter(m=>m.username).map(m=>m.username)).size }) };
};

// Execute the actual extension script inside the jsdom window
win.eval(fs.readFileSync('/workspace/content-script.js', 'utf8'));

const msgs = win.__chatArchiverParse();
console.log('parseChatMessages() returned', msgs.length, 'messages');
for (const m of msgs) {
  console.log(`  ${m.isSystem ? '[SYS]' : '[' + m.username + ']'} ts=${m.timestamp} reply=${m.reply ? m.reply.text : '-'} :: ${m.text}`);
}

// Assertions
const assert = require('assert');
assert.strictEqual(msgs.length, 5, 'expected 5 parsed messages');
assert.deepStrictEqual([...msgs.map(m => m.username)].map(String), ['Broken By Goofy','Brianasis','Brianasis','Brianasis','Broken By Goofy']);
assert.strictEqual(msgs[3].text, 'Top 3 kinks?', 'question card should strip badge text');
assert.strictEqual(msgs[4].reply.text, 'Top 3 kinks?', 'reply preview extracted');
assert.ok(!msgs.some(m => m.id.startsWith('sys-follow')), 'system banners without body are skipped');

(async () => {
  // let the script's initial syncNow() run
  await new Promise(r => setTimeout(r, 100));
  assert.ok(postedPayload, 'sync POSTed to local server');
  assert.strictEqual(postedPayload.sessionId, '0297a06e-6601-4227-8182-0556e53b3954');
  assert.strictEqual(postedPayload.messages.length, 5);
  console.log('\nALL TESTS PASSED — sync payload had', postedPayload.messages.length, 'messages (was 0 before fix)');
  process.exit(0);
})();
