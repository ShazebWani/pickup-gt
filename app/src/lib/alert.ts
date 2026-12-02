import { Alert, Platform, type AlertButton } from 'react-native';

// React Native Web does not implement Alert.alert, so on web the messages
// were silently dropped. This uses the browser's alert/confirm there.
export function showAlert(title: string, message?: string, buttons?: AlertButton[]) {
  if (Platform.OS !== 'web') {
    Alert.alert(title, message, buttons);
    return;
  }
  const text = message ? `${title}\n\n${message}` : title;
  const action = buttons?.find((b) => b.style !== 'cancel');
  if (buttons && buttons.length > 1 && action) {
    if (window.confirm(text)) action.onPress?.();
    else buttons.find((b) => b.style === 'cancel')?.onPress?.();
    return;
  }
  window.alert(text);
  buttons?.[0]?.onPress?.();
}
