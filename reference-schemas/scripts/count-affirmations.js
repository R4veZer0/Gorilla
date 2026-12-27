const fs = require('fs');

const path = 'D:/WWE2k26-resources/readthisjagoff.json';
const j = JSON.parse(fs.readFileSync(path, 'utf8'));
const msgs = j.messages || [];

let last = 0;
for (const m of msgs) {
  const t = m.time && (m.time.created || m.time.completed);
  if (t > last) last = t;
}
const from = last - 24 * 3600000;
const re = /you[’']?re right|your right|you are right/i;

let count = 0;
const examples = [];
for (const m of msgs) {
  if (m.type !== 'assistant') continue;
  const t = m.time && (m.time.created || m.time.completed);
  if (!t || t < from) continue;
  let text = '';
  for (const p of m.content || []) if (p.type === 'text' && p.text) text += p.text + ' ';
  if (re.test(text)) {
    count += 1;
    if (examples.length < 3) {
      const hit = text.match(/.{0,60}(you[’']?re right|your right|you are right).{0,40}/i);
      if (hit) examples.push(hit[0].replace(/\s+/g, ' '));
    }
  }
}

console.log('export window start', new Date(from).toISOString());
console.log('export window end  ', new Date(last).toISOString());
console.log('assistant messages containing the phrase in that 24h:', count);
for (const e of examples) console.log('  ...' + e + '...');
