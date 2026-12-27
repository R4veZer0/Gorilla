const fs = require('fs');
const j = JSON.parse(fs.readFileSync('D:/WWE2k26-resources/readthisjagoff.json', 'utf8'));
const msgs = j.messages || [];

let users = 0, assistants = 0;
let toolCalls = 0;
const tools = {};
const userTexts = [];
const assistantTexts = [];
let firstT = null, lastT = 0;

for (const m of msgs) {
  const t = m.time && (m.time.created || m.time.completed);
  if (t) { if (!firstT) firstT = t; if (t > lastT) lastT = t; }
  if (m.type === 'user') {
    users += 1;
    const text = (m.text || (m.metadata && m.metadata.displayText) || '').replace(/<[^>]+>/g, ' ');
    userTexts.push(text);
  } else if (m.type === 'assistant') {
    assistants += 1;
    let text = '';
    for (const p of m.content || []) {
      if (p.type === 'text' && p.text) text += p.text + '\n';
      if (p.type === 'tool') { toolCalls += 1; const n = p.name || 'unknown'; tools[n] = (tools[n] || 0) + 1; }
    }
    assistantTexts.push(text);
  }
}

console.log('messages', msgs.length, 'user', users, 'assistant', assistants);
console.log('toolCalls', toolCalls);
console.log('spanHours', ((lastT - firstT) / 3600000).toFixed(1));
console.log('top tools', JSON.stringify(Object.entries(tools).sort((a, b) => b[1] - a[1]).slice(0, 15)));

const avg = (a) => Math.round(a.reduce((x, y) => x + y.length, 0) / Math.max(1, a.length));
console.log('avg user chars', avg(userTexts), 'avg assistant chars', avg(assistantTexts));
console.log('assistant text total MB', (assistantTexts.reduce((x, y) => x + y.length, 0) / 1048576).toFixed(2));

const phrase = (arr, list) => list.map((p) => [p, arr.filter((t) => t.toLowerCase().includes(p)).length]).filter((x) => x[1]);
console.log('\nuser phrases', JSON.stringify(phrase(userTexts, [
  'not fast', 'done well', 'do it', 'do the work', 'stop', 'why', 'excuse', 'bullshit', 'fuck',
  'liar', 'lie', 'incapable', 'give up', 'again', 'nothing', 'you have', 'you are', 'same'
])));
console.log('\nassistant phrases', JSON.stringify(phrase(assistantTexts, [
  'i will', "i'll", 'next step', 'plan', 'promise', 'cannot', "can't", 'blocked', 'unverified',
  'honest', 'ledger', 'gate', 'i have not', 'not done', 'will do'
])));

// assistant messages per user turn
const turns = [];
let cur = null;
for (const m of msgs) {
  if (m.type === 'user') { cur = { user: (m.text || '').slice(0, 100), assistants: 0, tools: 0 }; turns.push(cur); }
  else if (m.type === 'assistant' && cur) {
    cur.assistants += 1;
    for (const p of m.content || []) if (p.type === 'tool') cur.tools += 1;
  }
}
const withTools = turns.filter((t) => t.tools > 0).length;
console.log('\nuser turns', turns.length, 'turns with any tool call', withTools, 'turns with none', turns.length - withTools);
const longest = turns.slice().sort((a, b) => b.assistants - a.assistants).slice(0, 5);
console.log('most assistant messages for one user turn:', longest.map((t) => t.assistants).join(', '));

// repeated instructions
const norm = (t) => t.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 90);
const counts = new Map();
for (const t of userTexts) { if (t.length < 30) continue; const k = norm(t); counts.set(k, (counts.get(k) || 0) + 1); }
console.log('\nrepeated user openings:');
for (const [k, n] of [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log('  ' + n + 'x  ' + k);
