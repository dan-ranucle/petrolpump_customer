import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, NativeModules } from 'react-native';

const rawApiUrl = process.env.API_URL || 'http://localhost:5000/api/v1';

export const API_BASE_URL = rawApiUrl.replace(/\/$/, '');
export const BASE_URL = rawApiUrl
  ? (API_BASE_URL.endsWith('/customer-app') ? API_BASE_URL : `${API_BASE_URL}/customer-app`)
  : '';

type UnauthorizedHandler = (message?: string) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export const setUnauthorizedHandler = (handler: UnauthorizedHandler | null) => {
  unauthorizedHandler = handler;
};

export const fetchWithAuth = async (endpoint: string, options: RequestInit = {}) => {
  const token = await AsyncStorage.getItem('userToken');
  const headers = {
    'Content-Type': 'application/json',
    'Bypass-Tunnel-Reminder': 'true',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

  let response;
  try {
    response = await fetch(`${BASE_URL}${endpoint}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err.name === 'AbortError') {
      console.log(`[API Timeout] Call to ${BASE_URL}${endpoint} timed out.`);
      throw new Error('Connection timed out. Please check your internet connection and try again.');
    }
    console.log(`[API Network Error] Call to ${BASE_URL}${endpoint} failed:`, err);
    throw new Error('Unable to connect to the server. Please check your internet connection and try again.');
  } finally {
    clearTimeout(timeoutId);
  }

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (e) {
    console.log('Failed to parse JSON response:', text);
    throw new Error('Unable to process server response. Please try again.');
  }

  if (!response.ok) {
    const isAuthEndpoint = endpoint.startsWith('/auth/');
    const isAccountInactive = data?.code === 'ACCOUNT_INACTIVE';
    if ((response.status === 401 || (response.status === 403 && isAccountInactive)) && !isAuthEndpoint) {
      await AsyncStorage.removeItem('userToken');
      unauthorizedHandler?.(data?.message);
    }
    throw new Error(data.message || data.error || 'Something went wrong. Please try again.');
  }

  return data;
};
