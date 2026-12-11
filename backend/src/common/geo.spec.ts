import { haversineKm } from './geo.js';

describe('haversineKm', () => {
  it('is zero for the same point and symmetric', () => {
    expect(haversineKm(26.9, 75.8, 26.9, 75.8)).toBe(0);
    expect(haversineKm(26.9, 75.8, 27.1, 76.0)).toBeCloseTo(haversineKm(27.1, 76.0, 26.9, 75.8), 9);
  });

  it('matches known distances', () => {
    // one degree of latitude is about 111.2 km
    expect(haversineKm(10, 70, 11, 70)).toBeCloseTo(111.2, 0);
    // Delhi to Jaipur, roughly 235 km as the crow flies
    expect(haversineKm(28.6139, 77.209, 26.9124, 75.7873)).toBeGreaterThan(225);
    expect(haversineKm(28.6139, 77.209, 26.9124, 75.7873)).toBeLessThan(245);
  });
});
