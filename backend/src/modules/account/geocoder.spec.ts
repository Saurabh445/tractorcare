import { placeFromNominatim } from './geocoder.js';

describe('placeFromNominatim', () => {
  it('turns an Indian village result into the fields the location picker saves', () => {
    const p = placeFromNominatim({
      lat: '27.3907',
      lon: '75.5562',
      display_name: 'Palsana, Sikar Tehsil, Sikar, Rajasthan, 332402, India',
      address: { village: 'Palsana', county: 'Sikar Tehsil', state_district: 'Sikar District', state: 'Rajasthan', postcode: '332 402' },
    });
    expect(p).toEqual({
      title: 'Palsana',
      subtitle: 'Sikar, Rajasthan, 332402',
      addressLine: 'Palsana, Sikar',
      villageTown: 'Palsana',
      district: 'Sikar',
      state: 'Rajasthan',
      pincode: '332402',
      lat: 27.3907,
      lng: 75.5562,
    });
  });

  it('keeps the street when there is one, and drops a postcode that is not an Indian pincode', () => {
    const p = placeFromNominatim({ lat: '26.9', lon: '75.8', display_name: 'MI Road, Jaipur', address: { road: 'MI Road', city: 'Jaipur', state: 'Rajasthan', postcode: 'n/a' } })!;
    expect(p.addressLine).toBe('MI Road');
    expect(p.title).toBe('Jaipur');
    expect(p.subtitle).toBe('MI Road, Rajasthan');
    expect(p.pincode).toBeNull();
  });

  it('falls back to the display name, and refuses results without coordinates', () => {
    expect(placeFromNominatim({ lat: '26.9', lon: '75.8', display_name: 'Somewhere, Rajasthan' })!.title).toBe('Somewhere');
    expect(placeFromNominatim({ lat: 'x', lon: '75.8' })).toBeNull();
  });
});
