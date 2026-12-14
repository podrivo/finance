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

const INDEXES = [
  ['IPCA', ipca.CACHE_FILE, ipca.fetchIPCA],
  ['Selic', selic.CACHE_FILE, selic.fetchSelic],
  ['Selic target', selicTarget.CACHE_FILE, selicTarget.fetchSelicTarget],
];

const failures = [];

for (const [name, file, fetchIndex] of INDEXES) {
  try {
    const previous = await readCache(file);
    const data = await fetchIndex({ previous, retries: 3 });

    if (JSON.stringify(data.series) === JSON.stringify(previous?.series)) {
      console.log(`${name}: no new data (latest: ${data.series.at(-1).date})`);
    } else {
      await writeCache(file, data);
      console.log(`${name}: updated from ${data.source} (latest: ${data.series.at(-1).date})`);
    }
  } catch (err) {
    console.error(`${name}: ${err.message}`);
    failures.push(`${name}: ${brief(err)}`);
    process.exitCode = 1;
  }
}

if (failures.length && process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `summary=${failures.join('; ')}\n`);
}
