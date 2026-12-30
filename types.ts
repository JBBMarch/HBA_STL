
export type Workflow = 'url' | 'manual' | 'regions';
export type RegionMode = 'find' | 'draw';
export type OutputFormat = 'wkt' | 'geojson' | 'kml' | 'shp';
export type MapTheme = 'dark' | 'light' | 'satellite';

// Define a minimal GeoJSON structure for typing
export interface GeoJSONFeature {
  type: 'Feature';
  properties: Record<string, any>;
  geometry: {
    type: string;
    coordinates: any[];
  };
}

export interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}
