import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { placeFromNominatim, type GeoPlace, type NominatimResult } from './geocoder.js';

const DEFAULT_URL = 'https://nominatim.openstreetmap.org';
const CACHE_LIMIT = 500;
const CACHE_TTL_MS = 6 * 3_600_000;
/** The public OpenStreetMap service allows one request a second; every caller waits its turn. */
const MIN_GAP_MS = 1_100;

/**
 * Address search and "what is at this point" for the location picker. The apps never call a geocoder themselves: the
 * server does, so the provider can be changed in one place (GEOCODER_URL) and the people using the apps are not sent
 * to a third party. Only the search text or the coordinates leave the server, never who asked.
 */
@Injectable()
export class GeocoderService {
  private readonly logger = new Logger(GeocoderService.name);
  private readonly cache = new Map<string, { at: number; value: GeoPlace[] }>();
  private queue: Promise<void> = Promise.resolve();
  private lastCall = 0;

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  private get baseUrl(): string | null {
    const url = this.config.get<string | undefined>('GEOCODER_URL') ?? DEFAULT_URL;
    return url.toLowerCase() === 'off' ? null : url.replace(/\/+$/, '');
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'GEOCODER_UNAVAILABLE',
      message: 'Address search is not available right now. Use your current location or place the pin on the map.',
    });
  }

  /** Runs calls one after another, at least [MIN_GAP_MS] apart. */
  private throttled<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const wait = this.lastCall + MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastCall = Date.now();
      return task();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchJson(path: string, params: Record<string, string>): Promise<unknown> {
    const base = this.baseUrl;
    if (!base) throw this.unavailable();
    const key = `${path}?${new URLSearchParams(params).toString()}`;
    const url = `${base}/${key}`;
    try {
      return await this.throttled(async () => {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'TractorMitra-server/1.0 (location picker)', Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) throw new Error(`geocoder answered ${res.status}`);
        return (await res.json()) as unknown;
      });
    } catch (error) {
      this.logger.warn(`Address search failed: ${error instanceof Error ? error.message : String(error)}`);
      throw this.unavailable();
    }
  }

  private cached(key: string): GeoPlace[] | undefined {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > CACHE_TTL_MS) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.value;
  }

  private remember(key: string, value: GeoPlace[]): void {
    if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: Date.now(), value });
  }

  /** Places matching a typed village, town, pincode or address, in India, best first. */
  async search(q: string, lang = 'en'): Promise<GeoPlace[]> {
    const key = `s:${lang}:${q.toLowerCase()}`;
    const hit = this.cached(key);
    if (hit) return hit;
    const raw = await this.fetchJson('search', { q, format: 'jsonv2', addressdetails: '1', countrycodes: 'in', limit: '8', 'accept-language': lang });
    const places = (Array.isArray(raw) ? (raw as NominatimResult[]) : []).map(placeFromNominatim).filter((p): p is GeoPlace => p !== null);
    this.remember(key, places);
    return places;
  }

  /** What is at a point (the GPS fix, or where the pin was dropped). Null when the geocoder knows nothing there. */
  async reverse(lat: number, lng: number, lang = 'en'): Promise<GeoPlace | null> {
    // About 10 m: a pin moved by a finger's width finds the same answer in the cache.
    const key = `r:${lang}:${lat.toFixed(4)},${lng.toFixed(4)}`;
    const hit = this.cached(key);
    if (hit) return hit[0] ?? null;
    const raw = await this.fetchJson('reverse', { lat: String(lat), lon: String(lng), format: 'jsonv2', addressdetails: '1', zoom: '16', 'accept-language': lang });
    const found = raw && typeof raw === 'object' && 'lat' in raw ? placeFromNominatim(raw as NominatimResult) : null;
    // Keep the exact point the person chose, not the centre of whatever the geocoder matched.
    const place = found ? { ...found, lat, lng } : null;
    this.remember(key, place ? [place] : []);
    return place;
  }
}
