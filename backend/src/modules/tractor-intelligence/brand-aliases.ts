/**
 * How the brand names written in the three workbooks map to the brands in our catalogue. Curated by hand, exact strings
 * only: a brand name is never matched by similarity, because a wrong brand would put the wrong filter on a tractor.
 *
 * `canonical` is the brand name we store. `shortNames` are the words a model may start with inside a cell that lists
 * several brands ("Preet 2549 / Kartar 4036"), used to tell which brand each model belongs to and to drop that prefix from
 * the model name (models are stored without their brand: "250 DI", not "Captain 250 DI").
 */
export interface BrandInfo {
  canonical: string;
  manufacturer?: string;
  shortNames: string[];
}

export const BRANDS: BrandInfo[] = [
  { canonical: 'Mahindra', manufacturer: 'Mahindra & Mahindra Ltd.', shortNames: ['Mahindra'] },
  { canonical: 'Swaraj', manufacturer: 'Mahindra & Mahindra (Swaraj Div.)', shortNames: ['Swaraj'] },
  { canonical: 'Sonalika', manufacturer: 'International Tractors Ltd. (ITL)', shortNames: ['Sonalika'] },
  { canonical: 'Massey Ferguson', manufacturer: 'TAFE (Tractors & Farm Equipment)', shortNames: ['Massey Ferguson', 'Massey', 'MF'] },
  { canonical: 'Eicher', manufacturer: 'TAFE Motors and Tractors Ltd.', shortNames: ['Eicher'] },
  { canonical: 'John Deere', manufacturer: 'John Deere India Pvt. Ltd.', shortNames: ['John Deere'] },
  { canonical: 'New Holland', manufacturer: 'CNH Industrial (India)', shortNames: ['New Holland'] },
  { canonical: 'Farmtrac', manufacturer: 'Escorts Kubota Ltd.', shortNames: ['Farmtrac', 'FT'] },
  { canonical: 'Powertrac', manufacturer: 'Escorts Kubota Ltd.', shortNames: ['Powertrac'] },
  { canonical: 'Kubota', manufacturer: 'Escorts Kubota Ltd.', shortNames: ['Kubota'] },
  { canonical: 'Solis / Yanmar', manufacturer: 'ITL & Yanmar Joint Venture', shortNames: ['Solis'] },
  { canonical: 'VST Shakti', manufacturer: 'VST Tillers Tractors Ltd.', shortNames: ['VST Shakti', 'VST'] },
  { canonical: 'ACE Tractors', manufacturer: 'Action Construction Equipment', shortNames: ['ACE'] },
  { canonical: 'Indo Farm', manufacturer: 'Indo Farm Equipment Ltd.', shortNames: ['Indo Farm'] },
  { canonical: 'Preet', manufacturer: 'Preet Tractors', shortNames: ['Preet'] },
  { canonical: 'Kartar', manufacturer: 'Kartar Agro', shortNames: ['Kartar'] },
  { canonical: 'Same Deutz-Fahr', manufacturer: 'SDF India Pvt. Ltd.', shortNames: ['SAME Deutz-Fahr', 'Same Deutz-Fahr', 'SDF'] },
  { canonical: 'Captain', manufacturer: 'Captain Tractors Pvt. Ltd.', shortNames: ['Captain'] },
];

/** A brand cell exactly as a workbook writes it → the brands it means (empty: it names no brand, for example "Universal"). */
const CELL_TO_BRANDS: Record<string, string[]> = {
  Mahindra: ['Mahindra'],
  Swaraj: ['Swaraj'],
  Sonalika: ['Sonalika'],
  'Massey Ferguson': ['Massey Ferguson'],
  'Massey Ferguson (TAFE)': ['Massey Ferguson'],
  Eicher: ['Eicher'],
  'John Deere': ['John Deere'],
  'New Holland': ['New Holland'],
  Farmtrac: ['Farmtrac'],
  'Farmtrac (Escorts)': ['Farmtrac'],
  'Farmtrac / Powertrac': ['Farmtrac', 'Powertrac'],
  Powertrac: ['Powertrac'],
  'Powertrac (Escorts)': ['Powertrac'],
  Kubota: ['Kubota'],
  'Solis / Yanmar': ['Solis / Yanmar'],
  'Solis / Preet / ACE': ['Solis / Yanmar', 'Preet', 'ACE Tractors'],
  'VST Shakti': ['VST Shakti'],
  'ACE Tractors': ['ACE Tractors'],
  'Indo Farm': ['Indo Farm'],
  'Preet / Indo Farm': ['Preet', 'Indo Farm'],
  'Preet / Kartar': ['Preet', 'Kartar'],
  'SAME Deutz-Fahr': ['Same Deutz-Fahr'],
  'Captain Tractors': ['Captain'],
  'Universal (0.5L Diesel)': [],
};

const byCanonical = new Map(BRANDS.map((b) => [b.canonical, b]));

export function brandInfo(canonical: string): BrandInfo | undefined {
  return byCanonical.get(canonical);
}

/** The brands a workbook's brand cell means, or `null` when the cell is a name this table does not know (an issue to report). */
export function brandsOfCell(cell: string): string[] | null {
  const key = cell.replace(/\s+/g, ' ').trim();
  return Object.prototype.hasOwnProperty.call(CELL_TO_BRANDS, key) ? CELL_TO_BRANDS[key]! : null;
}
