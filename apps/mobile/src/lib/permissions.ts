import { Linking } from 'react-native';

import { type PermissionResult } from './permission-result';

export type { PermissionResult };

/**
 * Ask just-in-time, when the user taps a feature that needs it (never on launch). The app currently needs no runtime
 * permission: photos and videos are chosen with the system picker (`launchImageLibraryAsync`), which works without
 * photo-library access, and native camera/microphone use (live hosting) is deferred, so their permissions are not
 * declared. Add a request here, with its app.json purpose string, when a feature really needs one.
 */
export const openAppSettings = (): Promise<void> => Linking.openSettings();
