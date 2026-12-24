import { create } from 'zustand';
import { Platform } from 'react-native';
import notifee from '@notifee/react-native';
import {
  CustomerNotification,
  fetchCustomerNotifications,
  markAllCustomerNotificationsRead,
  markCustomerNotificationRead,
} from '../services/notificationService';

interface NotificationState {
  notifications: CustomerNotification[];
  unreadCount: number;
  loading: boolean;
  loadNotifications: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  reset: () => void;
}

let hasInitialNotificationLoad = false;
const knownNotificationIds = new Set<string>();

export const useNotificationStore = create<NotificationState>((set, get) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,

  loadNotifications: async () => {
    set({ loading: true });
    try {
      const list = await fetchCustomerNotifications();

      if (Platform.OS === 'ios') {
        if (hasInitialNotificationLoad) {
          const newlyArrived = list.filter((n) => !n.read && !knownNotificationIds.has(n.id));
          for (const item of newlyArrived.slice(0, 3)) {
            await notifee.requestPermission().catch(() => {});
            await notifee
              .displayNotification({
                id: item.id,
                title: item.title || 'Vardan FuelPerks',
                body: item.message || '',
                data: {
                  notificationId: item.id,
                  type: item.type || '',
                  actionType: item.actionType || '',
                  ...(item.data && typeof item.data === 'object'
                    ? Object.fromEntries(
                        Object.entries(item.data).map(([k, v]) => [k, String(v ?? '')]),
                      )
                    : {}),
                },
                ios: {
                  sound: 'default',
                  foregroundPresentationOptions: {
                    alert: true,
                    banner: true,
                    list: true,
                    sound: true,
                    badge: true,
                  },
                },
              })
              .catch(() => {});
          }
        }
        list.forEach((n) => knownNotificationIds.add(n.id));
        hasInitialNotificationLoad = true;
      }

      set({
        notifications: list,
        unreadCount: list.filter((n) => !n.read).length,
      });
    } catch (err) {
      console.warn('[CustomerNotifications] Load failed:', err);
    } finally {
      set({ loading: false });
    }
  },

  markAsRead: async (id: string) => {
    const prev = get().notifications;
    const next = prev.map((n) => (n.id === id ? { ...n, read: true } : n));
    set({ notifications: next, unreadCount: next.filter((n) => !n.read).length });
    try {
      await markCustomerNotificationRead(id);
    } catch (err) {
      console.warn('[CustomerNotifications] Mark read failed:', err);
      set({ notifications: prev, unreadCount: prev.filter((n) => !n.read).length });
    }
  },

  markAllAsRead: async () => {
    const prev = get().notifications;
    const next = prev.map((n) => ({ ...n, read: true }));
    set({ notifications: next, unreadCount: 0 });
    try {
      await markAllCustomerNotificationsRead();
    } catch (err) {
      console.warn('[CustomerNotifications] Mark all read failed:', err);
      set({ notifications: prev, unreadCount: prev.filter((n) => !n.read).length });
    }
  },

  reset: () => {
    hasInitialNotificationLoad = false;
    knownNotificationIds.clear();
    set({ notifications: [], unreadCount: 0, loading: false });
  },
}));

