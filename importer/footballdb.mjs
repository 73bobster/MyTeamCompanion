// Read-only access to the shared football-data database (Neon project football-data, schema "ref") from the importer.
// Uses FOOTBALL_DATABASE_URL: the read-only role myteamcompanion_ro. Neon's SQL-over-HTTP endpoint, so no packages are needed.
// Tests call setSql() with a fake.
let injected = null;
export const setSql = (fn) => { injected = fn; };
export const hasDb = () => !!injected || !!process.env.FOOTBALL_DATABASE_URL;

export function makeSql(databaseUrl) {
  const endpoint = `https://${new URL(databaseUrl).hostname}/sql`;
  return async (query, params = []) => {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': databaseUrl, 'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'false' },
      body: JSON.stringify({ query, params }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`football-data: ${j.message || `HTTP ${r.status}`}`);
    return j.rows || [];
  };
}

export function sql(query, params) {
  if (injected) return injected(query, params);
  if (!process.env.FOOTBALL_DATABASE_URL) throw new Error('FOOTBALL_DATABASE_URL is not set');
  return makeSql(process.env.FOOTBALL_DATABASE_URL)(query, params);
}
