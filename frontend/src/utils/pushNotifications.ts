import { Alert, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import axios from 'axios';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.ngopi.top/api';
const EAS_PROJECT_ID =
  Constants.expoConfig?.extra?.eas?.projectId || '1f9f4ce1-d27a-4f60-960f-ef98e4b841dd';

let handlerConfigured = false;
let channelsCreated = false;

export const NGOPI_CHANNELS = {
  MESSAGES: 'ngopi_messages',
  CALLS: 'ngopi_calls',
  COMMUNITY: 'ngopi_community',
  ACTIVITIES: 'ngopi_activities',
  SYSTEM: 'ngopi_system',
} as const;

export function configureForegroundNotificationHandler() {
  if (Platform.OS === 'web' || handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

export async function ensureNgopiNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android' || channelsCreated) return;
  channelsCreated = true;

  await Notifications.setNotificationChannelAsync(NGOPI_CHANNELS.MESSAGES, {
    name: 'Ngopi Messages',
    description: 'Notifikasi pesan pribadi dan obrolan terenkripsi Ngopi',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: '#D4AF37',
    showBadge: true,
  });

  await Notifications.setNotificationChannelAsync(NGOPI_CHANNELS.CALLS, {
    name: 'Ngopi Calls',
    description: 'Notifikasi panggilan suara dan video masuk',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 700, 400, 700],
    lightColor: '#22C55E',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: true,
    enableVibrate: true,
    enableLights: true,
    showBadge: true,
  });

  await Notifications.setNotificationChannelAsync(NGOPI_CHANNELS.COMMUNITY, {
    name: 'Ngopi Community',
    description: 'Notifikasi grup Warkop, undangan, dan kontak baru',
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#D4AF37',
    showBadge: true,
  });

  await Notifications.setNotificationChannelAsync(NGOPI_CHANNELS.ACTIVITIES, {
    name: 'Ngopi Activities',
    description: 'Transaksi Poin Ngopi, Ngopinomic, Ngopi Green, dan Ngopi Pustaka',
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#10B981',
    showBadge: true,
  });

  await Notifications.setNotificationChannelAsync(NGOPI_CHANNELS.SYSTEM, {
    name: 'Ngopi System',
    description: 'Pengumuman resmi dan keamanan akun Ngopi',
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#38BDF8',
    showBadge: false,
  });
}

export async function requestNgopiPushPermissionWithExplanation(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === 'granted') {
    return true;
  }

  if (existing.canAskAgain === false) {
    return false;
  }

  const userAcceptedRationale = await new Promise<boolean>((resolve) => {
    Alert.alert(
      'Aktifkan Notifikasi Ngopi',
      'Izinkan Ngopi mengirim notifikasi agar Anda langsung menerima pesan baru, panggilan masuk, undangan Warkop, dan pembaruan Poin Ngopi meski aplikasi sedang ditutup.',
      [
        { text: 'Nanti Saja', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Izinkan', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });

  if (!userAcceptedRationale) {
    return false;
  }

  const requested = await Notifications.requestPermissionsAsync();
  return requested.status === 'granted';
}

export async function getNgopiExpoPushToken(promptIfNeeded = true): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  await ensureNgopiNotificationChannels();

  if (!Device.isDevice) {
    console.info('[Push] Physical Android device required for Expo Push Token.');
    return null;
  }

  const granted = promptIfNeeded
    ? await requestNgopiPushPermissionWithExplanation()
    : (await Notifications.getPermissionsAsync()).status === 'granted';

  if (!granted) return null;

  const tokenRes = await Notifications.getExpoPushTokenAsync({
    projectId: EAS_PROJECT_ID,
  });

  return tokenRes?.data || null;
}

export async function registerDevicePushTokenWithBackend(params: {
  jwtToken: string;
  expoPushToken: string;
}): Promise<boolean> {
  const { jwtToken, expoPushToken } = params;
  if (!jwtToken || !expoPushToken) return false;

  try {
    await axios.post(
      `${API_URL}/notifications/devices/register`,
      {
        token: expoPushToken,
        platform: Platform.OS,
        deviceName: Device.deviceName || null,
        deviceModel: Device.modelName || null,
        osVersion: Device.osVersion || null,
        appVersion: Constants.expoConfig?.version || '1.1.0',
      },
      {
        headers: { Authorization: `Bearer ${jwtToken}` },
        timeout: 10000,
      }
    );
    return true;
  } catch (err) {
    console.warn('[Push] Failed registering device token with backend:', err);
    return false;
  }
}

export async function unregisterDevicePushTokenWithBackend(params: {
  jwtToken: string;
  expoPushToken: string;
}): Promise<void> {
  const { jwtToken, expoPushToken } = params;
  if (!jwtToken || !expoPushToken) return;

  try {
    await axios.post(
      `${API_URL}/notifications/devices/unregister`,
      { token: expoPushToken },
      {
        headers: { Authorization: `Bearer ${jwtToken}` },
        timeout: 8000,
      }
    );
  } catch (err) {
    console.warn('[Push] Failed unregistering device token:', err);
  }
}
