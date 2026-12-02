export type WebMapMarker = {
  id: string;
  latitude: number;
  longitude: number;
  color?: string;
  label?: string;
};

export type WebMapProps = {
  center: { latitude: number; longitude: number };
  zoom?: number;
  markers: WebMapMarker[];
  onMarkerPress?: (id: string) => void;
  onMapPress?: (latitude: number, longitude: number) => void;
};
