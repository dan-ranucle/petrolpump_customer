import { create } from 'zustand';
import { Customer } from '../types/customer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchWithAuth, setUnauthorizedHandler } from '../services/apiClient';
import { unregisterCustomerDeviceToken } from '../services/notificationService';
import { useNotificationStore } from './notificationStore';

interface AuthState {
  isAuthenticated: boolean;
  user: Customer | null;
  authNotice: string | null;
  inactivePromptMessage: string | null;
  requestOtp: (mobile: string) => Promise<any>;
  login: (mobile: string, otp: string) => Promise<boolean>;
  logout: () => Promise<void>;
  forceLogout: (notice?: string) => Promise<void>;
  acknowledgeInactiveLogout: () => Promise<void>;
  clearAuthNotice: () => void;
  checkSession: () => Promise<void>;
  updateUser: (patch: Partial<Customer>) => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isAuthenticated: false,
  user: null,
  authNotice: null,
  inactivePromptMessage: null,
  clearAuthNotice: () => set({ authNotice: null }),
  requestOtp: async (mobile) => {
    const response = await fetchWithAuth('/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile }),
    });
    if (response && response.success === false) {
      throw new Error(response.message || response.error || 'Unable to send OTP. Please try again.');
    }
    return response;
  },
  login: async (mobile, otp) => {
    const response = await fetchWithAuth('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ mobile, otp }),
    });
    if (response.success) {
      await AsyncStorage.setItem('userToken', response.data.token);
      set({
        isAuthenticated: true,
        user: response.data.customer,
        authNotice: null,
        inactivePromptMessage: null,
      });
      return true;
    }
    throw new Error(response.message || response.error || 'Invalid OTP. Please try again.');
  },
  logout: async () => {
    await unregisterCustomerDeviceToken();
    useNotificationStore.getState().reset();
    await AsyncStorage.removeItem('userToken');
    set({
      isAuthenticated: false,
      user: null,
      authNotice: null,
      inactivePromptMessage: null,
    });
  },
  forceLogout: async (notice) => {
    const message = notice || 'Your account is inactive. Please contact the administrator.';
    await AsyncStorage.removeItem('userToken');
    if (get().isAuthenticated) {
      if (!get().inactivePromptMessage) {
        set({ inactivePromptMessage: message });
      }
      return;
    }
    useNotificationStore.getState().reset();
    set({
      isAuthenticated: false,
      user: null,
      authNotice: message,
      inactivePromptMessage: null,
    });
  },
  acknowledgeInactiveLogout: async () => {
    const message =
      get().inactivePromptMessage || 'Your account is inactive. Please contact the administrator.';
    useNotificationStore.getState().reset();
    await AsyncStorage.removeItem('userToken');
    set({
      isAuthenticated: false,
      user: null,
      inactivePromptMessage: null,
      authNotice: message,
    });
  },
  updateUser: (patch) => {
    set((state) => ({
      user: state.user ? { ...state.user, ...patch } : state.user,
    }));
  },
  checkSession: async () => {
    const wasAuthenticated = get().isAuthenticated;
    try {
      const token = await AsyncStorage.getItem('userToken');
      if (token) {
        const data = await fetchWithAuth('/profile');
        if (data.success) {
          const customer = data.data?.customer || data.data || data.customer;
          const status = String(customer?.user?.status || customer?.status || '').toUpperCase();
          if (status && status !== 'ACTIVE') {
            await get().forceLogout('Your account is inactive. Please contact the administrator.');
            return;
          }
          set({ isAuthenticated: true, user: customer });
          return;
        }
      }
    } catch {
      // If user was already logged in and call failed only due to network error,
      // unauthorizedHandler handles 401/ACCOUNT_INACTIVE; keep offline session intact.
      if (wasAuthenticated) {
        return;
      }
      await AsyncStorage.removeItem('userToken');
    }
    if (!wasAuthenticated) {
      set({ isAuthenticated: false, user: null });
    }
  },
}));

setUnauthorizedHandler((message) => {
  void useAuthStore.getState().forceLogout(message);
});