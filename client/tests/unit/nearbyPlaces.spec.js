import { describe, expect, it } from 'vitest';
import {
  NEARBY_GROUP_ORDER,
  nearbyGroupKey,
  nearbyPlaceDirectionsUrl,
  prepareNearbyPlaces,
} from '@/utils/nearbyPlaces';

describe('nearby place presentation', () => {
  it('deduplicates repeated names within a category and keeps the nearest one', () => {
    const places = prepareNearbyPlaces([
      { id: 'far', name: 'City Pharmacy', category: 'pharmacy', distanceKm: 1.8 },
      { id: 'near', name: 'City Pharmacy', category: 'pharmacy', distanceKm: 0.4 },
      { id: 'atm', name: 'City Pharmacy', category: 'atm', distanceKm: 2.2 },
    ]);

    expect(places.map((place) => place.id)).toEqual(['near', 'atm']);
  });

  it('sorts nearest first and pushes unknown distances to the end', () => {
    const places = prepareNearbyPlaces([
      { name: 'Unknown', category: 'other', distanceKm: null },
      { name: 'Far', category: 'park', distanceKm: 3.2 },
      { name: 'Close', category: 'cafe', distanceKm: 0.25 },
    ]);

    expect(places.map((place) => place.name)).toEqual(['Close', 'Far', 'Unknown']);
    expect(places[2].distanceKm).toBeNull();
  });

  it('normalizes snake_case fields and drops rows without a name', () => {
    const [place] = prepareNearbyPlaces([
      {
        name: '  Central Park ',
        category: 'park',
        distance_km: '1.1',
        travel_time_minutes: '14',
        travel_mode: 'walking',
        latitude: '21.03',
        longitude: '105.85',
      },
      { category: 'park', distanceKm: 0.3 },
    ]);

    expect(place.name).toBe('Central Park');
    expect(place.distanceKm).toBe(1.1);
    expect(place.travelTimeMinutes).toBe(14);
    expect(place.latitude).toBe(21.03);
    expect(place.group).toBe('outdoors');
  });

  it('maps every API category onto a known group', () => {
    expect(nearbyGroupKey('restaurant')).toBe('food');
    expect(nearbyGroupKey('cafe')).toBe('food');
    expect(nearbyGroupKey('pharmacy')).toBe('health');
    expect(nearbyGroupKey('atm')).toBe('money');
    expect(nearbyGroupKey('unknown-category')).toBe('other');
    expect(NEARBY_GROUP_ORDER).toContain('other');
  });

  it('builds Google directions with the travel mode and hotel origin', () => {
    const url = new URL(
      nearbyPlaceDirectionsUrl(
        { latitude: 21.03, longitude: 105.85, travelMode: 'public_transport' },
        { latitude: 21.02, longitude: 105.8 }
      )
    );

    expect(url.hostname).toBe('www.google.com');
    expect(url.searchParams.get('destination')).toBe('21.03,105.85');
    expect(url.searchParams.get('origin')).toBe('21.02,105.8');
    expect(url.searchParams.get('travelmode')).toBe('transit');
    expect(nearbyPlaceDirectionsUrl({ latitude: null, longitude: null })).toBeNull();
  });
});
