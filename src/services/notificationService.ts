import { Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import messaging, { FirebaseMessagingTypes } from '@react-native-firebase/messaging';
import Share from 'react-native-share';
import notifee, {
  AndroidAction,
  AndroidImportance,
  AndroidStyle,
  EventType,
  IOSNotificationCategoryAction,
} from '@notifee/react-native';
import { fetchWithAuth } from './apiClient';
import { navigateFromNotification } from '../navigation/navigationRef';

const STORED_FCM_TOKEN_KEY = '@customer_fcm_token';
const ANDROID_CHANNEL_ID = 'fuelpoint_customer_default';
const CUSTOMER_SUPPORTED_ACTIONS = new Set([
  'VIEW_TRANSACTION',
  'VIEW_INVOICE',
  'VIEW_DETAILS',
  'OPEN_LINK',
  'ACKNOWLEDGE',
]);

export interface CustomerNotificationAction {
  id: 'VIEW_TRANSACTION' | 'VIEW_INVOICE' | 'VIEW_DETAILS' | 'OPEN_LINK' | 'ACKNOWLEDGE';
  label: string;
  actionType: 'VIEW_TRANSACTION' | 'VIEW_INVOICE' | 'VIEW_DETAILS' | 'OPEN_LINK' | 'ACKNOWLEDGE';
}

export interface CustomerNotification {
  id: string;
  userId?: string | null;
  type: string;
  title: string;
  message: string;
  read: boolean;
  data?: Record<string, any> | null;
  actionType?: string | null;
  actions?: CustomerNotificationAction[] | null;
  actionStatus?: string | null;
  actedAt?: string | null;
  createdAt: string;
}

export interface RegisteredDevice {
  id: string;
  platform: 'ANDROID' | 'IOS' | 'WEB';
  appType: 'CUSTOMER' | 'WORKER' | 'ADMIN';
  deviceInfo?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

const getPlatform = (): 'ANDROID' | 'IOS' => (Platform.OS === 'ios' ? 'IOS' : 'ANDROID');
const getDeviceInfo = (): string => `${Platform.OS} ${Platform.Version}`;

export const ensureCustomerNotificationChannel = async (): Promise<string> => {
  return notifee.createChannel({
    id: ANDROID_CHANNEL_ID,
    name: 'Vardan FuelPerks Alerts',
    importance: AndroidImportance.HIGH,
    sound: 'default',
  });
};

export const requestCustomerNotificationPermission = async (): Promise<boolean> => {
  try {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        return false;
      }
    }

    if (Platform.OS === 'ios') {
      await notifee.requestPermission().catch(() => {});
    }

    const authStatus = await messaging().requestPermission();
    return (
      authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
      authStatus === messaging.AuthorizationStatus.PROVISIONAL
    );
  } catch (err) {
    console.warn('[CustomerPush] Permission request failed:', err);
    return false;
  }
};

export const registerCustomerDeviceToken = async (): Promise<string | null> => {
  try {
    await ensureCustomerNotificationChannel();
    await requestCustomerNotificationPermission();

    if (Platform.OS === 'ios' && !messaging().isDeviceRegisteredForRemoteMessages) {
      await messaging().registerDeviceForRemoteMessages();
    }

    const token = await messaging().getToken();
    if (!token) return null;

    await fetchWithAuth('/notifications/tokens', {
      method: 'POST',
      body: JSON.stringify({
        token,
        platform: getPlatform(),
        deviceInfo: getDeviceInfo(),
      }),
    });

    await AsyncStorage.setItem(STORED_FCM_TOKEN_KEY, token);
    return token;
  } catch (err) {
    console.warn('[CustomerPush] Token registration failed:', err);
    return null;
  }
};

export const refreshCustomerDeviceToken = async (newToken: string): Promise<void> => {
  try {
    const oldToken = (await AsyncStorage.getItem(STORED_FCM_TOKEN_KEY)) || undefined;
    await fetchWithAuth('/notifications/tokens', {
      method: 'PUT',
      body: JSON.stringify({
        oldToken,
        newToken,
        platform: getPlatform(),
        deviceInfo: getDeviceInfo(),
      }),
    });
    await AsyncStorage.setItem(STORED_FCM_TOKEN_KEY, newToken);
  } catch (err) {
    console.warn('[CustomerPush] Token refresh sync failed:', err);
  }
};

export const unregisterCustomerDeviceToken = async (): Promise<void> => {
  try {
    let token = await AsyncStorage.getItem(STORED_FCM_TOKEN_KEY);
    if (!token) {
      token = await messaging().getToken().catch(() => null);
    }

    if (token) {
      await fetchWithAuth('/notifications/tokens', {
        method: 'DELETE',
        body: JSON.stringify({ token }),
      }).catch((err) => {
        console.warn('[CustomerPush] Backend token unregister failed:', err);
      });
    }

    await AsyncStorage.removeItem(STORED_FCM_TOKEN_KEY);
  } catch (err) {
    console.warn('[CustomerPush] Token unregister error:', err);
  }
};

export const getCustomerRegisteredDevices = async (): Promise<RegisteredDevice[]> => {
  const res = await fetchWithAuth('/notifications/devices');
  return Array.isArray(res?.data) ? res.data : [];
};

type SupportedCustomerActionId =
  | 'VIEW_TRANSACTION'
  | 'VIEW_INVOICE'
  | 'VIEW_DETAILS'
  | 'OPEN_LINK'
  | 'ACKNOWLEDGE';

interface ParsedCustomerAction {
  id: SupportedCustomerActionId;
  title: string;
}

const DEFAULT_CUSTOMER_ACTION_LABELS: Record<SupportedCustomerActionId, string> = {
  VIEW_TRANSACTION: 'View Transaction',
  VIEW_INVOICE: 'View Invoice',
  VIEW_DETAILS: 'View Details',
  OPEN_LINK: 'Open Link',
  ACKNOWLEDGE: 'Got It',
};

const normalizeCustomerActionId = (rawValue: unknown): SupportedCustomerActionId | null => {
  if (rawValue === null || rawValue === undefined) return null;
  const val = String(rawValue).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (val === 'VIEW_TRANSACTION' || val === 'TRANSACTION') return 'VIEW_TRANSACTION';
  if (val === 'VIEW_INVOICE' || val === 'INVOICE') return 'VIEW_INVOICE';
  if (val === 'VIEW_DETAILS' || val === 'VIEW' || val === 'DETAILS') return 'VIEW_DETAILS';
  if (val === 'ACKNOWLEDGE' || val === 'GOT_IT' || val === 'ACK') return 'ACKNOWLEDGE';
  if (val === 'OPEN_LINK' || val === 'LINK' || val === 'OPEN_URL' || val === 'OPEN_OFFER') {
    return 'OPEN_LINK';
  }
  return null;
};

const extractCustomerLinkUrl = (data?: Record<string, any> | null): string => {
  if (!data) return '';
  const candidate = data.linkUrl || data.url || data.offerUrl || data.redirectUrl || '';
  return typeof candidate === 'string' ? candidate.trim() : '';
};

const parseCustomerActions = (data?: Record<string, any>): ParsedCustomerAction[] => {
  if (!data) return [];

  const collected: ParsedCustomerAction[] = [];
  const seen = new Set<SupportedCustomerActionId>();
  const addAction = (id: SupportedCustomerActionId | null, customLabel?: unknown) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const labelStr = typeof customLabel === 'string' ? customLabel.trim() : '';
    collected.push({
      id,
      title: labelStr || DEFAULT_CUSTOMER_ACTION_LABELS[id],
    });
  };

  let rawActions: any = data.actions ?? data.buttons;
  if (typeof rawActions === 'string') {
    const trimmed = rawActions.trim();
    if (trimmed.startsWith('[')) {
      try {
        rawActions = JSON.parse(trimmed);
      } catch {
        rawActions = trimmed.split(',').map((s) => s.trim());
      }
    } else if (trimmed.length > 0) {
      rawActions = trimmed.split(',').map((s) => s.trim());
    }
  }

  if (Array.isArray(rawActions)) {
    for (const item of rawActions) {
      if (typeof item === 'string') {
        addAction(normalizeCustomerActionId(item));
      } else if (item && typeof item === 'object') {
        const id = normalizeCustomerActionId(
          item.actionType ?? item.id ?? item.type ?? item.action ?? item.key,
        );
        addAction(id, item.label ?? item.title ?? item.text);
      }
    }
  }

  if (data.actionType) {
    addAction(normalizeCustomerActionId(data.actionType), data.actionLabel);
  }

  if (extractCustomerLinkUrl(data)) {
    addAction('OPEN_LINK', data.linkLabel);
  }

  return collected.slice(0, 3);
};

const buildAndroidActions = (parsed: ParsedCustomerAction[]): AndroidAction[] | undefined => {
  if (parsed.length === 0) return undefined;
  return parsed.map((action) => ({
    title: action.title,
    pressAction:
      action.id === 'ACKNOWLEDGE'
        ? { id: action.id }
        : { id: action.id, launchActivity: 'default' },
  }));
};

const ensureIOSCustomerCategory = async (
  parsed: ParsedCustomerAction[],
): Promise<string | undefined> => {
  if (Platform.OS !== 'ios' || parsed.length === 0) return undefined;
  const categoryId = `customer_${parsed.map((a) => a.id.toLowerCase()).join('_')}`;
  const iosActions: IOSNotificationCategoryAction[] = parsed.map((action) => ({
    id: action.id,
    title: action.title,
    foreground: action.id !== 'ACKNOWLEDGE',
  }));
  try {
    await notifee.setNotificationCategories([{ id: categoryId, actions: iosActions }]);
    return categoryId;
  } catch (err) {
    console.warn('[CustomerPush] Failed to register iOS notification categories:', err);
    return undefined;
  }
};

export const hasCustomerActionButtons = (data?: Record<string, any> | null): boolean =>
  parseCustomerActions(data ?? undefined).length > 0;

const clearSystemFcmNotifications = async (): Promise<void> => {
  if (Platform.OS !== 'android') return;
  try {
    await NativeModules.FcmNotificationHelper?.clearSystemFcmNotifications?.();
  } catch {
    // Ignore if native module is unavailable
  }
};

export const displayForegroundNotification = async (
  remoteMessage: FirebaseMessagingTypes.RemoteMessage,
  options?: { replaceSystemBanner?: boolean },
): Promise<void> => {
  const title =
    remoteMessage.notification?.title ||
    (typeof remoteMessage.data?.title === 'string' ? remoteMessage.data.title : 'Vardan FuelPerks');
  const body =
    remoteMessage.notification?.body ||
    (typeof remoteMessage.data?.message === 'string'
      ? remoteMessage.data.message
      : typeof remoteMessage.data?.body === 'string'
        ? remoteMessage.data.body
        : '');

  if (!title && !body) return;

  const channelId = await ensureCustomerNotificationChannel();
  const rawData = remoteMessage.data as Record<string, any> | undefined;
  const parsedActions = parseCustomerActions(rawData);
  const androidActions = buildAndroidActions(parsedActions);
  const iosCategoryId = await ensureIOSCustomerCategory(parsedActions);

  if (options?.replaceSystemBanner && Platform.OS === 'android') {
    await clearSystemFcmNotifications();
  }

  if (Platform.OS === 'ios') {
    await notifee.requestPermission().catch(() => {});
  }

  await notifee.displayNotification({
    id: remoteMessage.messageId || undefined,
    title,
    body,
    data: remoteMessage.data as Record<string, string> | undefined,
    android: {
      channelId,
      smallIcon: 'ic_notification_petrolpump',
      largeIcon: 'ic_notification_logo',
      circularLargeIcon: true,
      color: '#F5841F',
      importance: AndroidImportance.HIGH,
      pressAction: { id: 'default' },
      ...(body ? { style: { type: AndroidStyle.BIGTEXT, text: body } } : {}),
      ...(androidActions ? { actions: androidActions } : {}),
    },
    ios: {
      ...(iosCategoryId ? { categoryId: iosCategoryId } : {}),
      sound: 'default',
      foregroundPresentationOptions: {
        alert: true,
        banner: true,
        list: true,
        sound: true,
        badge: true,
      },
    },
  });

  if (options?.replaceSystemBanner && Platform.OS === 'android') {
    await new Promise<void>((resolve) => setTimeout(resolve, 350));
    await clearSystemFcmNotifications();
  }
};

export const displayLocalCustomerNotification = async (
  notification: CustomerNotification,
): Promise<void> => {
  const title = notification.title || 'Vardan FuelPerks';
  const body = notification.message || '';
  if (!title && !body) return;

  const extraData =
    notification.data && typeof notification.data === 'object' ? notification.data : {};
  const mergedData: Record<string, any> = {
    ...extraData,
    notificationId: notification.id,
    type: notification.type || '',
    ...(notification.actionType ? { actionType: notification.actionType } : {}),
    ...(Array.isArray(notification.actions) && notification.actions.length > 0
      ? { actions: notification.actions }
      : {}),
  };

  const parsedActions = parseCustomerActions(mergedData);
  const iosCategoryId = await ensureIOSCustomerCategory(parsedActions);

  const stringData: Record<string, string> = {};
  for (const [k, v] of Object.entries(mergedData)) {
    if (v !== undefined && v !== null) {
      stringData[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
  }

  if (Platform.OS === 'ios') {
    await notifee.requestPermission().catch(() => {});
  }

  await notifee.displayNotification({
    id: notification.id,
    title,
    body,
    data: stringData,
    ios: {
      ...(iosCategoryId ? { categoryId: iosCategoryId } : {}),
      sound: 'default',
      foregroundPresentationOptions: {
        alert: true,
        banner: true,
        list: true,
        sound: true,
        badge: true,
      },
    },
  });
};

export const executeCustomerNotificationAction = async (
  notificationId: string,
  actionId: string,
): Promise<void> => {
  try {
    await fetchWithAuth(`/notifications/${notificationId}/action`, {
      method: 'POST',
      body: JSON.stringify({ actionId }),
    });
  } catch (err) {
    console.warn('[CustomerPush] Action report skipped:', err);
  }
};

export const handleCustomerNotificationInteraction = async (
  data?: Record<string, any> | null,
  actionId?: string,
): Promise<void> => {
  const rawActionType =
    typeof data?.actionType === 'string' ? data.actionType.trim().toUpperCase() : '';
  if (rawActionType === 'OPEN_DOWNLOADED_RECEIPT' || actionId?.toUpperCase() === 'OPEN_DOWNLOADED_RECEIPT') {
    const target = Platform.OS === 'android' ? data?.fileUri || data?.filePath : data?.filePath;
    if (typeof target === 'string') {
      if (NativeModules.ReceiptFileModule?.openPdf) {
        await NativeModules.ReceiptFileModule.openPdf(target).catch(() => {});
      } else if (Platform.OS === 'ios') {
        const fileUrl = target.startsWith('file://') ? target : `file://${target}`;
        await Share.open({
          url: fileUrl,
          type: 'application/pdf',
          failOnCancel: false,
        }).catch(() => {});
      }
    }
    return;
  }

  const notificationId =
    typeof data?.notificationId === 'string'
      ? data.notificationId
      : typeof data?.id === 'string'
        ? data.id
        : undefined;
  const resolvedAction =
    actionId && actionId !== 'default'
      ? normalizeCustomerActionId(actionId) ?? actionId.toUpperCase()
      : normalizeCustomerActionId(data?.actionType);

  if (notificationId && resolvedAction && CUSTOMER_SUPPORTED_ACTIONS.has(resolvedAction)) {
    await Promise.allSettled([
      executeCustomerNotificationAction(notificationId, resolvedAction),
      markCustomerNotificationRead(notificationId),
    ]);
  }
  if (resolvedAction === 'ACKNOWLEDGE') {
    return;
  }
  const rawLink = extractCustomerLinkUrl(data);
  if (resolvedAction === 'OPEN_LINK' && rawLink) {
    const url = /^https?:\/\//i.test(rawLink) ? rawLink : `https://${rawLink}`;
    await Linking.openURL(url).catch(() => {});
    return;
  }
  navigateFromNotification(data, resolvedAction ?? undefined);
};

export const isForceLogoutPush = (data?: Record<string, any> | null): boolean =>
  data?.type === 'ACCOUNT_INACTIVE' || data?.actionType === 'FORCE_LOGOUT';

export const startCustomerPushListeners = (
  onIncomingNotification?: () => void,
  onForceLogout?: (message?: string) => void,
): (() => void) => {
  let unsubMessage = () => {};
  let unsubTokenRefresh = () => {};
  let unsubOpenedApp = () => {};

  try {
    unsubMessage = messaging().onMessage(async (remoteMessage) => {
      try {
        if (isForceLogoutPush(remoteMessage.data as Record<string, any> | undefined)) {
          onForceLogout?.('Your account is inactive. Please contact the administrator.');
          return;
        }
        await displayForegroundNotification(remoteMessage);
        onIncomingNotification?.();
      } catch (err) {
        console.warn('[CustomerPush] Foreground display error:', err);
      }
    });

    unsubTokenRefresh = messaging().onTokenRefresh((newToken) => {
      void refreshCustomerDeviceToken(newToken);
    });

    unsubOpenedApp = messaging().onNotificationOpenedApp((remoteMessage) => {
      void handleCustomerNotificationInteraction(remoteMessage.data);
    });

    messaging()
      .getInitialNotification()
      .then((initialMessage) => {
        if (initialMessage) {
          void handleCustomerNotificationInteraction(initialMessage.data);
        }
      })
      .catch((err) => console.warn('[CustomerPush] getInitialNotification failed:', err));
  } catch (err) {
    console.warn('[CustomerPush] Firebase listeners skipped:', err);
  }

  const unsubNotifeeForeground = notifee.onForegroundEvent(({ type, detail }) => {
    if (type === EventType.PRESS || type === EventType.ACTION_PRESS) {
      void handleCustomerNotificationInteraction(
        detail.notification?.data as Record<string, any> | undefined,
        detail.pressAction?.id,
      );
      if (detail.notification?.id) {
        void notifee.cancelNotification(detail.notification.id);
      }
      onIncomingNotification?.();
    }
  });

  notifee
    .getInitialNotification()
    .then((initial) => {
      if (initial?.notification) {
        void handleCustomerNotificationInteraction(
          initial.notification.data as Record<string, any> | undefined,
          initial.pressAction?.id,
        );
        if (initial.notification.id) {
          void notifee.cancelNotification(initial.notification.id);
        }
      }
    })
    .catch((err) => console.warn('[CustomerPush] notifee.getInitialNotification failed:', err));

  return () => {
    unsubMessage();
    unsubTokenRefresh();
    unsubOpenedApp();
    unsubNotifeeForeground();
  };
};

export const fetchCustomerNotifications = async (): Promise<CustomerNotification[]> => {
  const res = await fetchWithAuth('/notifications');
  return Array.isArray(res?.data) ? res.data : [];
};

export const markCustomerNotificationRead = async (id: string): Promise<void> => {
  await fetchWithAuth(`/notifications/${id}/read`, { method: 'PATCH' });
};

export const markAllCustomerNotificationsRead = async (): Promise<void> => {
  await fetchWithAuth('/notifications/mark-all-read', { method: 'POST' });
};
