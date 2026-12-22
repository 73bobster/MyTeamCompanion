// football-data ref.departures -> SQL for public.pro_departures. A club the feed covers replaces its hand-entered rows; other clubs keep theirs.
//   node importer/departures.mjs departures.json > departures.sql
import fs from 'node:fs';
import { slugFor } from './refdata.mjs';

const q = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

export function departuresSql(rows) {
  if (!rows.length) return '-- no departures in football-data yet: nothing changed\n';
  const slugs = [...new Set(rows.map((r) => slugFor(r.club)))];
  const out = ['begin;', `delete from public.pro_departures where slug in (${slugs.map(q).join(',')});`];
  for (const r of rows) out.push(`insert into public.pro_departures (slug, name, status, to_club) values (${q(slugFor(r.club))}, ${q(r.name)}, ${q(r.status)}, ${q(r.to_club)}) on conflict (slug, name) do nothing;`);
  out.push('commit;');
  return out.join('\n') + '\n';
}
if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(departuresSql(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))));
