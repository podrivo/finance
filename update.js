import { appendFileSync } from 'node:fs';
import { readCache, writeCache } from './cache.js';
import * as ipca from './ipca.js';
import * as selic from './selic.js';
import * as selicTarget from './selic-target.js';

// One line for the Actions annotation. Full URLs stay in the step log.
function brief(err) {
  return String(err?.message ?? err)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/https?:\/\/[^\s;)]+/g, (url) => {
      try {
        const u = new URL(url);
        const series = u.pathname.match(/bcdata\.sgs\.(\d+)/);
        const table = u.pathname.match(/\/t\/(\d+)/);
        return [u.hostname, series ? `series ${series[1]}` : table ? `table ${table[1]}` : '']
          .filter(Boolean)
          .join(' ');
      } catch {
        return 'API';
      }
    })
    .replace(/\s*->\s*/g, ' ')
    .replace(/Unexpected token .*?is not valid JSON/g, 'response was not JSON');
}

// Last month these series are allowed to include. The fetchers drop the month still in progress.
function lastClosedMonth() {
  const [year, month] = new Date().toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }).split('-').map(Number);
  const closed = new Date(Date.UTC(year, month - 2, 1));
  return closed.toISOString().slice(0, 7);
}

// 502/503 and an XML error page mean SGS is down, not that our request changed.
function upstreamDown(err) {
  if (typeof err?.status === 'number') return err.status === 429 || err.status >= 500;
  if (err?.name === 'TimeoutError' || err?.name === 'TypeError' || err?.name === 'SyntaxError') return true;
  const msg = String(err?.message ?? '');
  return /HTTP (429|5\d\d)/.test(msg) || /not valid JSON|Unexpected token/.test(msg);
}

const INDEXES = [
  ['IPCA', ipca.CACHE_FILE, ipca.fetchIPCA],
  ['Selic', selic.CACHE_FILE, selic.fetchSelic],
  ['Selic target', selicTarget.CACHE_FILE, selicTarget.fetchSelicTarget],
];

const failures = [];

for (const [name, file, fetchIndex] of INDEXES) {
  let previous;
  try {
    previous = await readCache(file);
    const data = await fetchIndex({ previous, retries: 3 });

    if (JSON.stringify(data.series) === JSON.stringify(previous?.series)) {
      console.log(`${name}: no new data (latest: ${data.series.at(-1).date})`);
    } else {
      await writeCache(file, data);
      console.log(`${name}: updated from ${data.source} (latest: ${data.series.at(-1).date})`);
    }
  } catch (err) {
    const cachedThrough = previous?.series?.at(-1)?.date;
    // Nothing newer can be stored until the month closes, so a dead SGS changes no file.
    if (cachedThrough >= lastClosedMonth() && upstreamDown(err)) {
      const line = `${name}: upstream unavailable (${brief(err)}); cache already has ${cachedThrough}`;
      console.warn(line);
      if (process.env.GITHUB_ACTIONS) console.log(`::warning::${line.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
      continue;
    }
    console.error(`${name}: ${err.message}`);
    failures.push(`${name}: ${brief(err)}`);
    process.exitCode = 1;
  }
}

if (failures.length && process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `summary=${failures.join('; ')}\n`);
}
