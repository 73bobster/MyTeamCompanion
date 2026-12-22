// football-data ref.departures -> SQL for public.pro_departures. The sync replaces only the rows it wrote itself; hand-entered rows stay (the feed updates one it also has).
//   node importer/departures.mjs departures.json > departures.sql
import fs from 'node:fs';
import { slugFor } from './refdata.mjs';

const q = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

export function departuresSql(rows) {
  if (!rows.length) return '-- no departures in football-data yet: nothing changed\n';
  const out = ['begin;', "delete from public.pro_departures where source = 'feed';"];
  for (const r of rows) out.push(`insert into public.pro_departures (slug, name, status, to_club, source) values (${q(slugFor(r.club))}, ${q(r.name)}, ${q(r.status)}, ${q(r.to_club)}, 'feed') on conflict (slug, name) do update set status = excluded.status, to_club = excluded.to_club;`);
  out.push('commit;');
  return out.join('\n') + '\n';
}
if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(departuresSql(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))));
