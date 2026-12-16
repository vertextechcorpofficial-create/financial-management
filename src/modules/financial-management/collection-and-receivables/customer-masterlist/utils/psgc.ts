import philippines from "philippines";

interface RawRegion {
  name: string;
  long: string;
  key: string;
}

interface RawProvince {
  name: string;
  region: string;
  key: string;
}

interface RawCity {
  name: string;
  province: string;
  city?: boolean;
}

const rawData = philippines as unknown as {
  regions?: RawRegion[];
  provinces?: RawProvince[];
  cities?: RawCity[];
};

const REGIONS: RawRegion[] = Array.isArray(rawData.regions) ? rawData.regions : [];
const PROVINCES: RawProvince[] = Array.isArray(rawData.provinces)
  ? rawData.provinces
  : [];
const CITIES: RawCity[] = Array.isArray(rawData.cities) ? rawData.cities : [];

export interface PsgcOption {
  value: string;
  label: string;
  name: string;
}

export function getPsgcRegionOptions(): PsgcOption[] {
  return REGIONS.map((r) => ({
    value: r.key,
    label: `${r.name} — ${r.long}`,
    name: `${r.name} (${r.long})`,
  }));
}

export function getPsgcProvinceOptions(regionCode: string): PsgcOption[] {
  if (!regionCode) return [];
  return PROVINCES.filter((p) => p.region === regionCode)
    .map((p) => ({
      value: p.key,
      label: p.name,
      name: p.name,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function getPsgcCityOptions(provinceCode: string): PsgcOption[] {
  if (!provinceCode) return [];
  return CITIES.filter((c) => c.province === provinceCode)
    .map((c) => {
      const code = `${c.province}:${c.name}`;
      const label = c.city && !/city/i.test(c.name) ? `${c.name} City` : c.name;
      return {
        value: code,
        label,
        name: label,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Extracts Latitude & Longitude from common Google Maps share URLs (`@lat,lng` or `q=lat,lng`)
 */
export function parseCoordsFromGoogleMapsUrl(
  url: string,
): { latitude: string; longitude: string } | null {
  if (!url) return null;
  const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    return { latitude: atMatch[1], longitude: atMatch[2] };
  }
  const qMatch = url.match(/[?&](?:q|ll|center)=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (qMatch) {
    return { latitude: qMatch[1], longitude: qMatch[2] };
  }
  return null;
}
