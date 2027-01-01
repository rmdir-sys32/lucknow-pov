// Neon access over its HTTP SQL endpoint (same pattern as Toolbin).
// Direct Postgres from the Muse VM fails SSL negotiation; the HTTP
// endpoint works from both the VM and Vercel functions.
//
// The connection string comes from MICRO_PROJECTS_DATABASE_URL (the shared
// "Micro Projects" Neon project; Lucknow POV owns the `lucknow-pov` schema).
// It lives only in Vercel env vars / local files, never in code.

export function neonSqlUrl(connectionString) {
  const host = new URL(connectionString).hostname.replace('-pooler', '');
  return `https://${host}/sql`;
}

/** Run one parameterised query, return rows. Throws on any failure. */
export async function neonQuery(
  query,
  params = [],
  connectionString = process.env.MICRO_PROJECTS_DATABASE_URL,
  fetchImpl = fetch,
) {
  if (!connectionString) throw new Error('MICRO_PROJECTS_DATABASE_URL not set');
  const response = await fetchImpl(neonSqlUrl(connectionString), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Neon-Connection-String': connectionString,
    },
    body: JSON.stringify({ query, params }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Neon HTTP ${response.status}`);
  const data = await response.json();
  return Array.isArray(data.rows) ? data.rows : [];
}
