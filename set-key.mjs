#!/usr/bin/env node
// Encrypts the Gemini API key with the site password and embeds it in index.html,
// then commits + pushes so every browser gets the key after entering the password.
// Usage: node set-key.mjs            (prompts, hidden input)
//        SITE_PASSWORD=.. GEMINI_KEY=.. node set-key.mjs [--no-push]
import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';
import readline from 'readline';
const dir = new URL('.', import.meta.url).pathname;
const ITER = 600000;

function ask(q) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => rl.output.write(s.startsWith(q) ? q : (s === '\r\n' || s === '\n' ? s : '*'));
    rl.question(q, a => { rl.close(); res(a.trim()); });
  });
}
const password = process.env.SITE_PASSWORD ?? await ask('Site password: ');
const key = process.env.GEMINI_KEY ?? await ask('Gemini API key (leave blank for none): ');
if (!password) { console.error('Password required'); process.exit(1); }

if (key) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=' + encodeURIComponent(key));
  if (!r.ok) { console.error('Gemini rejected this key:', (await r.json().catch(() => ({}))).error?.message || r.status); process.exit(1); }
  console.log('Key verified with Gemini.');
}

const enc = new TextEncoder(), b64 = u => Buffer.from(u).toString('base64');
const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify({ v: 1, key }))));
const vault = JSON.stringify({ v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct), hasKey: !!key });

const file = dir + 'index.html';
const html = readFileSync(file, 'utf8');
const re = /(<script id="vault" type="application\/json">)[\s\S]*?(<\/script>)/;
if (!re.test(html)) { console.error('vault tag not found in index.html'); process.exit(1); }
writeFileSync(file, html.replace(re, (m, a, b) => a + vault + b));
console.log('Vault written to index.html.');

if (!process.argv.includes('--no-push')) {
  execSync(`git -C "${dir}" add index.html && git -C "${dir}" commit -q -m "Update encrypted vault" && git -C "${dir}" push -q`, { stdio: 'inherit' });
  console.log('Pushed. GitHub Pages updates in ~1 minute; browsers will ask for the password again.');
}
