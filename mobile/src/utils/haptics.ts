import ReactNativeHapticFeedback from 'react-native-haptic-feedback';

const OPTIONS = {
  enableVibrateFallback: false,
  ignoreAndroidSystemSettings: false,
};

export function hapticLight() {
  try {
    ReactNativeHapticFeedback.trigger('impactLight', OPTIONS);
  } catch {
    // ignore on unsupported devices
  }
}

export function hapticMedium() {
  try {
    ReactNativeHapticFeedback.trigger('impactMedium', OPTIONS);
  } catch {
    // ignore
  }
}

export function hapticSelection() {
  try {
    ReactNativeHapticFeedback.trigger('selection', OPTIONS);
  } catch {
    // ignore
  }
}

export function hapticSuccess() {
  try {
    ReactNativeHapticFeedback.trigger('notificationSuccess', OPTIONS);
  } catch {
    // ignore
  }
}
