/**
 * @format
 */

globalThis.RNFB_SILENCE_MODULAR_DEPRECATION_WARNINGS = true;

import { AppRegistry } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import messaging from '@react-native-firebase/messaging';
import notifee, { EventType } from '@notifee/react-native';
import App from './App';
import { name as appName } from './app.json';
import {
  displayForegroundNotification,
  handleCustomerNotificationInteraction,
  hasCustomerActionButtons,
  isForceLogoutPush,
  hasCustomerActionButtons,
} from './src/services/notificationService';

// Background & terminated FCM handler (must be registered outside React lifecycle).
// Display Notifee notification for data-only pushes AND replace any plain OS FCM banner
// when the payload includes data/action buttons so actions and colored logo appear even when app is closed.
// Background & terminated FCM handler (must be registered outside React lifecycle).
// Display Notifee notification for data-only pushes AND replace any plain OS FCM banner
// when the payload includes data/action buttons so actions and colored logo appear even when app is closed.
messaging().setBackgroundMessageHandler(async (remoteMessage) => {
  if (!remoteMessage.data) return;
  if (isForceLogoutPush(remoteMessage.data)) {
    await AsyncStorage.removeItem('userToken');
    return;
  }
  const shouldReplaceSystemBanner =
    Boolean(remoteMessage.notification) &&
    (hasCustomerActionButtons(remoteMessage.data) ||
      Boolean(
        remoteMessage.data.notificationId ||
          remoteMessage.data.title ||
          remoteMessage.data.message ||
          remoteMessage.data.body,
      ));
  if (!remoteMessage.notification || shouldReplaceSystemBanner) {
    await displayForegroundNotification(remoteMessage, {
      replaceSystemBanner: shouldReplaceSystemBanner,
    });
  }
});

notifee.onBackgroundEvent(async ({ type, detail }) => {
  if (type === EventType.PRESS || type === EventType.ACTION_PRESS) {
    await handleCustomerNotificationInteraction(detail.notification?.data, detail.pressAction?.id);
    if (detail.notification?.id) {
      await notifee.cancelNotification(detail.notification.id);
    }
  }
});

AppRegistry.registerComponent(appName, () => App);
