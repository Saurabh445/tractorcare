/** One place found by the address search, in the shape the apps' location picker uses. */
export interface GeoPlace {
  /** A short name for the location bar: the village or town, else the first part of the address. */
  title: string;
  /** The rest of the address on one line. */
  subtitle: string;
  addressLine: string;
  villageTown: string | null;
  district: string | null;
  state: string | null;
  pincode: string | null;
  lat: number;
  lng: number;
}

interface NominatimAddress {
  house_number?: string;
  road?: string;
  neighbourhood?: string;
  suburb?: string;
  hamlet?: string;
  village?: string;
  town?: string;
  city?: string;
  municipality?: string;
  county?: string;
  state_district?: string;
  state?: string;
  postcode?: string;
}

export interface NominatimResult {
  lat: string;
  lon: string;
  display_name?: string;
  address?: NominatimAddress;
}

const clean = (v: string | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};

/** Turns one Nominatim (OpenStreetMap) result into a [GeoPlace]. Returns null for a result without usable coordinates. */
export function placeFromNominatim(r: NominatimResult): GeoPlace | null {
  const lat = Number(r.lat);
  const lng = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const a = r.address ?? {};
  const villageTown = clean(a.village ?? a.town ?? a.city ?? a.hamlet ?? a.municipality ?? a.suburb);
  // In India the "state_district" is the district; "county" is usually the tehsil, used only when nothing better exists.
  const district = clean(a.state_district ?? a.county)?.replace(/\s+district$/i, '') ?? null;
  const state = clean(a.state);
  const postcode = clean(a.postcode)?.replace(/\s+/g, '') ?? null;
  const pincode = postcode && /^\d{6}$/.test(postcode) ? postcode : null;
  const street = [clean(a.house_number), clean(a.road), clean(a.neighbourhood), a.suburb !== villageTown ? clean(a.suburb) : null].filter(Boolean).join(', ');
  const display = clean(r.display_name) ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const parts = display.split(',').map((p) => p.trim()).filter(Boolean);
  const title = villageTown ?? parts[0] ?? display;
  const addressLine = (street || [villageTown, district].filter(Boolean).join(', ') || display).slice(0, 200);
  const subtitle = [street || null, villageTown && street ? villageTown : null, district, state, pincode].filter((p) => p && p !== title).join(', ') || display;
  return { title, subtitle, addressLine, villageTown, district, state, pincode, lat, lng };
}
