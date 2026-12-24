import React, { useEffect } from 'react';
import { AppState, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { AlertTriangle } from 'lucide-react-native';
import AuthNavigator from './AuthNavigator';
import CustomerNavigator from './CustomerNavigator';
import { useAuthStore } from '../store/authStore';
import { useNotificationStore } from '../store/notificationStore';
import LoadingScreen from '../components/LoadingScreen';
import {
  navigationRef,
  flushPendingNotificationNavigation,
} from './navigationRef';
import {
  registerCustomerDeviceToken,
  startCustomerPushListeners,
} from '../services/notificationService';

const RootNavigator = () => {
  const {
    isAuthenticated,
    checkSession,
    forceLogout,
    inactivePromptMessage,
    acknowledgeInactiveLogout,
  } = useAuthStore();
  const [loading, setLoading] = React.useState(true);

  useEffect(() => {
    const init = async () => {
      try {
        // Add a 10 second timeout so the app never hangs forever
        await Promise.race([
          checkSession(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Session check timed out')), 10000)
          )
        ]);
      } catch {
        // Continue silently as logged out when session check fails or times out
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [checkSession]);

  useEffect(() => {
    if (!isAuthenticated) return;
    flushPendingNotificationNavigation();
    void registerCustomerDeviceToken();
    void useNotificationStore.getState().loadNotifications();
    const cleanupPush = startCustomerPushListeners(
      () => {
        void useNotificationStore.getState().loadNotifications();
      },
      (msg) => {
        void forceLogout(msg);
      },
    );

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void checkSession();
        void useNotificationStore.getState().loadNotifications();
      }
    });

    const intervalId = setInterval(() => {
      void checkSession();
      void useNotificationStore.getState().loadNotifications();
    }, 15000);

    return () => {
      cleanupPush();
      appStateSub.remove();
      clearInterval(intervalId);
    };
  }, [isAuthenticated, checkSession, forceLogout]);

  if (loading) {
    return <LoadingScreen message="Starting Vardan FuelPerks..." />;
  }

  return (
    <NavigationContainer ref={navigationRef} onReady={flushPendingNotificationNavigation}>
      {isAuthenticated ? <CustomerNavigator /> : <AuthNavigator />}
      <Modal
        visible={Boolean(inactivePromptMessage)}
        transparent
        animationType="fade"
        onRequestClose={() => {}}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.iconWrap}>
              <AlertTriangle size={28} color="#DC2626" />
            </View>
            <Text style={styles.modalTitle}>Account Inactive</Text>
            <Text style={styles.modalMessage}>
              {inactivePromptMessage ||
                'Your account is inactive. Please contact the administrator.'}
            </Text>
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.okButton}
              onPress={() => {
                void acknowledgeInactiveLogout();
              }}
            >
              <Text style={styles.okButtonText}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(9, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 10,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FEE2E2',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#09172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 14,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  okButton: {
    width: '100%',
    backgroundColor: '#DC2626',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  okButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});

export default RootNavigator;
