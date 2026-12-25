// Downloads the FAA edition in effect today and keeps only one airport's lines.
//   node tools/fetch-cifp.mjs KRDU   ->  tools/data/krdu-cifp.txt
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { extract, parse } from './cifp.mjs';

const icao = process.argv[2] ?? 'KRDU';
const DAY = 86400e3, known = Date.UTC(2026, 11, 24);          // editions start every 28 days from here
const date = new Date(known + Math.floor((Date.now() - known) / (28 * DAY)) * 28 * DAY).toISOString().slice(0, 10);
const url = `https://aeronav.faa.gov/Upload_313-d/cifp/CIFP_${date.slice(2).replaceAll('-', '')}.zip`;

const res = await fetch(url);
if (!res.ok) throw new Error(`${url}: ${res.status}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cifp-'));
try {
  fs.writeFileSync(path.join(dir, 'cifp.zip'), Buffer.from(await res.arrayBuffer()));
  const text = execFileSync('unzip', ['-p', path.join(dir, 'cifp.zip'), 'FAACIFP18'], { maxBuffer: 200e6 }).toString('latin1');
  const lines = extract(text.split(/\r?\n/), icao), found = parse(lines, icao);
  if (!found.length) throw new Error(`No procedures for ${icao} in ${url}`);
  fs.mkdirSync('tools/data', { recursive: true });
  fs.writeFileSync(`tools/data/${icao.toLowerCase()}-cifp.txt`, [`# FAA CIFP ${date}`, ...lines, ''].join('\n'));
  console.log(`${icao}: ${found.length} procedures from the ${date} edition`);
} finally { fs.rmSync(dir, { recursive: true }); }
