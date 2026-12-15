/**
 * Roadmap 107/108: puts a provider suggestion into the project. Imports the item into the
 * library when needed (rights `unreviewed`, 099/101) and approves it for the project (104).
 * Returns an error message, or null on success.
 */
export async function addSuggestionToProject(
  projectId: string,
  item: { provider: string; providerAssetId: string; library: { id: string } | null },
): Promise<string | null> {
  const problemText = (body: unknown) =>
    (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';
  let assetId = item.library?.id ?? null;
  if (!assetId) {
    const res = await fetch('/api/v1/media-assets/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: item.provider, providerAssetId: item.providerAssetId }),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 409 && body?.error?.code === 'duplicate')
      assetId = body.error.details?.field ?? null;
    else if (!res.ok) return problemText(body);
    else assetId = (body as { id: string }).id;
    if (!assetId) return 'The item is already in the library; add it from the gallery.';
  }
  const res = await fetch(`/api/v1/projects/${projectId}/media`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetIds: [assetId], decision: 'approved' }),
  });
  if (res.ok) return null;
  return problemText(await res.json().catch(() => null));
}
