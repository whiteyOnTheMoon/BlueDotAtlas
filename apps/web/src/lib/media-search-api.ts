import type { NextRequest } from 'next/server';
import {
  parseAssetLicenseInput,
  parseMediaAssetInput,
  type MediaKind,
} from '@bluedotatlas/core/media-assets';
import {
  createMediaAsset,
  findLibraryAssets,
  MediaAssetDuplicate,
  recordAssetLicense,
} from '@bluedotatlas/db/api';
import {
  assetInputFrom,
  licenseProposalFrom,
  MediaProviderError,
  MediaRegistry,
  nasaImagesAdapter,
  wikimediaCommonsAdapter,
} from '@bluedotatlas/providers/media';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 099/101: media search over the registered providers (098: NASA, Wikimedia Commons), item details and the import
 * of a provider item into the library (097). Imports are always `unreviewed`: blocked until the
 * rights review documents a clearance. Admin only.
 */
export function mediaRegistry() {
  return new MediaRegistry([nasaImagesAdapter, wikimediaCommonsAdapter], { env: process.env });
}

const KINDS: readonly MediaKind[] = ['image', 'video', 'audio', 'graphic'];
const PROVIDER = /^[a-z][a-z0-9_]{1,39}$/;
const ASSET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** Provider errors map to HTTP: unknown/off → 404/409, temporary → 503, the rest → 502. */
function providerProblem(error: MediaProviderError) {
  const status =
    error.code === 'not_found'
      ? 404
      : error.code === 'invalid_query'
        ? 400
        : error.code === 'disabled' ||
            error.code === 'not_configured' ||
            error.code === 'unsupported'
          ? 409
          : error.transient || error.code === 'timeout'
            ? 503
            : 502;
  return problem(status, 'provider_' + error.code, error.toJSON().message, 'provider');
}

export async function listMediaProvidersRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Route does not accept query parameters', 'query');
  }
  return result({ providers: mediaRegistry().list() });
}

export async function mediaSearchRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  const allowed = new Set(['q', 'kinds', 'providers', 'page']);
  if ([...params.keys()].some((k) => !allowed.has(k) || params.getAll(k).length > 1)) {
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  }
  const kinds = params.get('kinds')?.split(',') ?? undefined;
  if (kinds && kinds.some((k) => !KINDS.includes(k as MediaKind))) {
    return problem(400, 'invalid_input', 'Unknown media kind', 'kinds');
  }
  const providers = params.get('providers')?.split(',') ?? undefined;
  if (providers && providers.some((p) => !PROVIDER.test(p))) {
    return problem(400, 'invalid_input', 'Invalid provider', 'providers');
  }
  const page = params.get('page');
  if (page !== null && !/^[1-9]\d?$/.test(page)) {
    return problem(400, 'invalid_input', 'Invalid page', 'page');
  }
  let search;
  try {
    search = await mediaRegistry().searchAll(
      {
        text: params.get('q') ?? '',
        ...(kinds ? { kinds: kinds as MediaKind[] } : {}),
        ...(page ? { page: Number(page) } : {}),
      },
      providers,
    );
  } catch (error) {
    if (error instanceof MediaProviderError) {
      return problem(400, 'invalid_input', 'Search text must be 2–200 characters', 'q');
    }
    throw error;
  }
  return databaseAction(async (connection) => {
    const library = await findLibraryAssets(connection, search.candidates);
    return result({
      ...search,
      candidates: search.candidates.map((c) => ({
        ...c,
        library: library.get(c.provider + '\u0000' + c.providerAssetId) ?? null,
      })),
    });
  });
}

function itemParams(raw: { provider: string; assetId: string }) {
  const provider = raw.provider;
  const assetId = decodeURIComponent(raw.assetId);
  return PROVIDER.test(provider) && ASSET_ID.test(assetId) ? { provider, assetId } : null;
}

export async function mediaItemRoute(
  request: NextRequest,
  params: Promise<{ provider: string; assetId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Route does not accept query parameters', 'query');
  }
  const item = itemParams(await params);
  if (!item) return problem(400, 'invalid_input', 'Invalid provider item', 'id');
  try {
    const details = await mediaRegistry().details(item.provider, item.assetId);
    return databaseAction(async (connection) => {
      const library = await findLibraryAssets(connection, [details]);
      return result({
        ...details,
        library: library.get(details.provider + '\u0000' + details.providerAssetId) ?? null,
      });
    });
  } catch (error) {
    if (error instanceof MediaProviderError) return providerProblem(error);
    throw error;
  }
}

/**
 * Adds a provider item to the library: asset from the details (largest rendition's type and
 * size; the SHA-256 follows with the download, 105) plus the provider's license information
 * as an UNREVIEWED revision. Third-party items arrive with license kind `unknown`.
 */
export async function importMediaRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (
    !json ||
    typeof json !== 'object' ||
    Array.isArray(json) ||
    Object.keys(json).sort().join() !== 'provider,providerAssetId' ||
    typeof json.provider !== 'string' ||
    typeof json.providerAssetId !== 'string'
  ) {
    return problem(400, 'invalid_input', 'Expected { provider, providerAssetId }', 'body');
  }
  const item = itemParams({ provider: json.provider, assetId: json.providerAssetId });
  if (!item) return problem(400, 'invalid_input', 'Invalid provider item', 'providerAssetId');
  let details;
  try {
    details = await mediaRegistry().details(item.provider, item.assetId);
  } catch (error) {
    if (error instanceof MediaProviderError) return providerProblem(error);
    throw error;
  }
  const orig = details.renditions[0] ?? null;
  let asset, proposal;
  try {
    asset = parseMediaAssetInput(assetInputFrom(details, orig ?? undefined));
    proposal = parseAssetLicenseInput(licenseProposalFrom(details.provider, details.license));
  } catch {
    // Provider data that does not fit the library model is refused, never stored half-way.
    return providerProblem(new MediaProviderError(item.provider, 'unexpected_response'));
  }
  return databaseAction(async (connection) => {
    try {
      const created = await createMediaAsset(connection, asset, details.preview?.url ?? null);
      return result(await recordAssetLicense(connection, created.id, proposal), 201);
    } catch (error) {
      if (error instanceof MediaAssetDuplicate) {
        return problem(409, 'duplicate', 'This item is already in the library', error.existingId);
      }
      throw error;
    }
  });
}

export function rejectReadOnly(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
export function rejectImportMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
