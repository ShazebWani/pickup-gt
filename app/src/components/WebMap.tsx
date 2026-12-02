// Native placeholder: native screens use react-native-maps directly.
// The real implementation is WebMap.web.tsx, picked automatically on web.
import type { StyleProp, ViewStyle } from 'react-native';
import type { WebMapProps } from './WebMap.types';

export type { WebMapMarker, WebMapProps } from './WebMap.types';

export default function WebMap(_props: WebMapProps & { style?: StyleProp<ViewStyle> }) {
  return null;
}
