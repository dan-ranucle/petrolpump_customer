import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  AppStateStatus,
  Dimensions,
  Easing,
  Image,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import RNFS from 'react-native-fs';
import { SvgUri } from 'react-native-svg';
import Video from 'react-native-video';
import { API_BASE_URL, fetchWithAuth } from '../services/apiClient';

const normalizeMediaUrl = (rawUrl?: string | null): string | null => {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  // Preserve base64 data URIs untouched (strip embedded newlines that iOS UIImage rejects)
  if (/^data:/i.test(trimmed)) {
    return trimmed.replace(/\s+/g, '');
  }
  const apiOriginMatch = API_BASE_URL.match(/^(https?):\/\/([^/]+)/i);
  const apiScheme = apiOriginMatch ? apiOriginMatch[1].toLowerCase() : 'https';
  const apiHost = apiOriginMatch ? apiOriginMatch[2].toLowerCase() : '';
  const apiOrigin = apiOriginMatch ? `${apiScheme}://${apiHost}` : '';

  let resolved = trimmed;
  if (!/^https?:\/\//i.test(resolved)) {
    resolved = apiOrigin
      ? `${apiOrigin}${resolved.startsWith('/') ? resolved : `/${resolved}`}`
      : resolved;
  } else if (apiScheme === 'https' && apiHost && /^http:\/\//i.test(resolved)) {
    // Backend behind reverse proxy may return http://<apiHost>/... — upgrade to https:// for iOS ATS
    const urlHost = resolved.replace(/^http:\/\//i, '').split('/')[0].toLowerCase();
    if (urlHost === apiHost) {
      resolved = resolved.replace(/^http:\/\//i, 'https://');
    }
  }
  // Only encode raw spaces so presigned URL query params (%2F, %3D, %2B) are never corrupted
  return resolved.replace(/ /g, '%20');
};

export type AdDisplayFormat =
  | 'CIRCLE'
  | 'SQUARE'
  | 'RECTANGLE'
  | 'FULL_PAGE'
  | 'BOTTOM_LARGE_SQUARE';

export type AdScheduleType = 'ALWAYS' | 'DAILY' | 'WEEKLY' | 'MONTHLY';

interface Advertisement {
  id: string;
  title: string;
  description?: string | null;
  mediaType: 'IMAGE' | 'VIDEO';
  mediaUrl?: string | null;
  linkUrl?: string | null;
  displayFormat?: AdDisplayFormat;
  scheduleType?: AdScheduleType;
  scheduleDays?: number[];
  maxViewsPerDay?: number | null;
  maxViewsPerWeek?: number | null;
  maxViewsPerMonth?: number | null;
  displayOrder: number;
}

const REFRESH_MS = 5 * 60 * 1000;
const CLOSE_DELAY_SEC = 3;
const STORAGE_KEY = '@fuelpoint_customer_ad_views_v1';
const PRUNE_MS = 35 * 24 * 60 * 60 * 1000;

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const CIRCLE_SIZE = Math.min(SCREEN_WIDTH - 64, 280);
const SQUARE_SIZE = Math.min(SCREEN_WIDTH - 56, 290);
const RECT_WIDTH = SCREEN_WIDTH - 36;
const RECT_HEIGHT = Math.round(Math.min(220, RECT_WIDTH * 0.58));
const BOTTOM_LARGE_SQUARE_HEIGHT = Math.round(Math.min(SCREEN_WIDTH * 0.3, 125));

type ViewHistoryMap = Record<string, number[]>;

const isSameLocalDay = (ts: number, now: Date) => {
  const d = new Date(ts);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
};

const getStartOfLocalWeek = (now: Date) => {
  const d = new Date(now);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const isSameLocalMonth = (ts: number, now: Date) => {
  const d = new Date(ts);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
};

const matchesSchedule = (ad: Advertisement, now: Date): boolean => {
  const type = ad.scheduleType || 'ALWAYS';
  const days = Array.isArray(ad.scheduleDays) ? ad.scheduleDays : [];
  if (type === 'WEEKLY' && days.length > 0) {
    return days.includes(now.getDay());
  }
  if (type === 'MONTHLY' && days.length > 0) {
    return days.includes(now.getDate());
  }
  return true;
};

const matchesFrequencyCaps = (
  ad: Advertisement,
  history: number[],
  now: Date,
): boolean => {
  const type = ad.scheduleType || 'ALWAYS';
  if (type === 'ALWAYS') return true;
  if (type === 'DAILY' && ad.maxViewsPerDay != null) {
    const todayCount = history.filter((ts) => isSameLocalDay(ts, now)).length;
    if (todayCount >= ad.maxViewsPerDay) return false;
  }
  if (type === 'WEEKLY' && ad.maxViewsPerWeek != null) {
    const weekStart = getStartOfLocalWeek(now);
    const weekCount = history.filter((ts) => ts >= weekStart).length;
    if (weekCount >= ad.maxViewsPerWeek) return false;
  }
  if (type === 'MONTHLY' && ad.maxViewsPerMonth != null) {
    const monthCount = history.filter((ts) => isSameLocalMonth(ts, now)).length;
    if (monthCount >= ad.maxViewsPerMonth) return false;
  }
  return true;
};

const loadViewHistory = async (): Promise<ViewHistoryMap> => {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const recordViews = async (adIds: string[]): Promise<void> => {
  if (adIds.length === 0) return;
  try {
    const now = Date.now();
    const cutoff = now - PRUNE_MS;
    const map = await loadViewHistory();
    for (const id of adIds) {
      const existing = Array.isArray(map[id]) ? map[id].filter((t) => t >= cutoff) : [];
      existing.push(now);
      map[id] = existing;
    }
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Non-critical storage error
  }
};

/**
 * Multi-format centered poster-only Advertisement renderer for the Customer App Home screen.
 * - CIRCLE, SQUARE, RECTANGLE, and FULL_PAGE render centered on a full-page overlay with a close button.
 * - BOTTOM_LARGE_SQUARE renders centered at the bottom of the Home screen.
 * - Poster-only (no title, no description), proper fit via resizeMode="contain".
 * - Enforces weekly/monthly schedules and per-day / per-week / per-month view caps.
 */
// Module-level session state: persists across tab/page navigation while the app is open,
// and resets ONLY on fresh app launch or when returning from background ('background' -> 'active').
let sessionAdsCache: Advertisement[] = [];
let sessionLoaded = false;
let sessionClosedIds: Record<string, boolean> = {};
let sessionRecordedIds: Set<string> = new Set();

const ResilientAdImage: React.FC<{ uri: string; adId: string; title?: string }> = ({
  uri,
  adId,
  title,
}) => {
  const [resolvedUri, setResolvedUri] = useState<string>(uri);
  const [triedLocalDownload, setTriedLocalDownload] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setResolvedUri(uri);
    setTriedLocalDownload(false);
    setLoadError(null);
  }, [uri]);

  const isSvg = /\.svg(\?.*)?$/i.test(resolvedUri) || /^data:image\/svg\+xml/i.test(resolvedUri);

  const handleImageError = async (errMsg?: string) => {
    if (triedLocalDownload || /^file:/i.test(resolvedUri)) {
      setLoadError(errMsg || 'Image failed to load');
      return;
    }
    setTriedLocalDownload(true);
    const safeId = adId.replace(/[^a-zA-Z0-9_-]/g, '_');

    // If base64 data URI failed in iOS <Image>, write it to a local cache file and render file://
    const dataMatch = uri.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/i);
    if (dataMatch) {
      try {
        const rawExt = dataMatch[1].toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg');
        const localPath = `${RNFS.CachesDirectoryPath}/ad_${safeId}.${rawExt}`;
        await RNFS.writeFile(localPath, dataMatch[2], 'base64');
        setResolvedUri(`file://${localPath}`);
        setLoadError(null);
        return;
      } catch (e: any) {
        setLoadError(`base64: ${e?.message || 'write failed'}`);
        return;
      }
    }

    if (/^data:/i.test(uri)) {
      setLoadError(errMsg || 'Unsupported data URI');
      return;
    }

    try {
      const extMatch = uri.split('?')[0].match(/\.(png|jpe?g|gif|webp|bmp)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
      const localPath = `${RNFS.CachesDirectoryPath}/ad_${safeId}.${ext}`;

      // First try WITHOUT Authorization header (S3/R2/GCS presigned URLs reject Authorization headers with 400)
      let res = await RNFS.downloadFile({
        fromUrl: uri,
        toFile: localPath,
        headers: {
          Accept: 'image/*,*/*;q=0.8',
          'Bypass-Tunnel-Reminder': 'true',
        },
      }).promise;

      // Retry with Bearer token only if our own API origin returned 401/403
      const apiOrigin = API_BASE_URL.match(/^https?:\/\/[^/]+/i)?.[0] || '';
      if ((res.statusCode === 401 || res.statusCode === 403) && apiOrigin && uri.startsWith(apiOrigin)) {
        const token = await AsyncStorage.getItem('userToken');
        if (token) {
          res = await RNFS.downloadFile({
            fromUrl: uri,
            toFile: localPath,
            headers: {
              Accept: 'image/*,*/*;q=0.8',
              'Bypass-Tunnel-Reminder': 'true',
              Authorization: `Bearer ${token}`,
            },
          }).promise;
        }
      }

      if (res.statusCode >= 200 && res.statusCode < 300) {
        setResolvedUri(`file://${localPath}`);
        setLoadError(null);
      } else {
        setLoadError(`HTTP ${res.statusCode}`);
      }
    } catch (e: any) {
      setLoadError(e?.message || errMsg || 'Download failed');
    }
  };

  if (loadError) {
    return (
      <View style={styles.adFallbackWrap}>
        <Text style={styles.adFallbackTitle} numberOfLines={2}>
          {title || 'Advertisement'}
        </Text>
      </View>
    );
  }

  if (isSvg) {
    return <SvgUri uri={resolvedUri} width="100%" height="100%" />;
  }

  return (
    <Image
      source={{ uri: resolvedUri }}
      style={styles.posterImage}
      resizeMode="contain"
      onError={(e) => {
        void handleImageError(e?.nativeEvent?.error);
      }}
    />
  );
};

const AdTicker = () => {
  const [ads, setAds] = useState<Advertisement[]>(sessionAdsCache);
  const [closedIds, setClosedIds] = useState<Record<string, boolean>>(sessionClosedIds);
  const [readyToShow, setReadyToShow] = useState<boolean>(false);
  const [popupCountdown, setPopupCountdown] = useState<number>(CLOSE_DELAY_SEC);
  const [bottomCountdown, setBottomCountdown] = useState<number>(CLOSE_DELAY_SEC);
  const popupOpacity = useRef(new Animated.Value(0)).current;
  const popupScale = useRef(new Animated.Value(0.92)).current;

  // Smooth settle delay so Home screen finishes rendering after login before showing ads
  useEffect(() => {
    const t = setTimeout(() => setReadyToShow(true), 450);
    return () => clearTimeout(t);
  }, []);

  const loadAds = useCallback(async (forceReset: boolean, isCancelled: () => boolean) => {
    if (sessionLoaded && !forceReset) {
      if (!isCancelled()) {
        setAds(sessionAdsCache);
        setClosedIds({ ...sessionClosedIds });
      }
      return;
    }

    if (forceReset) {
      sessionClosedIds = {};
      sessionRecordedIds = new Set();
      if (!isCancelled()) {
        setClosedIds({});
      }
    }

    try {
      const res = await fetchWithAuth('/advertisements');
      const incoming: Advertisement[] = Array.isArray(res?.data) ? res.data : [];
      const history = await loadViewHistory();
      const now = new Date();

      const eligible = incoming
        .map((ad) => ({ ...ad, mediaUrl: normalizeMediaUrl(ad.mediaUrl) }))
        .filter((ad) => {
          if (!ad.mediaUrl) return false;
          if (!matchesSchedule(ad, now)) return false;
          const adHistory = Array.isArray(history[ad.id]) ? history[ad.id] : [];
          return matchesFrequencyCaps(ad, adHistory, now);
        });

      sessionAdsCache = eligible;
      sessionLoaded = true;

      if (!isCancelled()) {
        setAds(eligible);
      }
    } catch {
      // Non-critical: keep last good list (or stay hidden).
    }
  }, []);

  // Load once per app session (not on every tab switch), and reload when app returns from background
  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    let lastState: AppStateStatus = AppState.currentState;

    void loadAds(false, isCancelled);

    const sub = AppState.addEventListener('change', (nextState) => {
      if (lastState === 'background' && nextState === 'active') {
        sessionLoaded = false;
        void loadAds(true, isCancelled);
      }
      lastState = nextState;
    });

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [loadAds]);

  const bottomLargeSquareAd = ads.find(
    (a) => a.displayFormat === 'BOTTOM_LARGE_SQUARE' && !closedIds[a.id],
  );
  const activePopupAd = ads.find(
    (a) => a.displayFormat !== 'BOTTOM_LARGE_SQUARE' && !closedIds[a.id],
  );

  // Record view only when an ad is actually displayed on screen (once per app session)
  useEffect(() => {
    const shownIds: string[] = [];
    if (bottomLargeSquareAd && !sessionRecordedIds.has(bottomLargeSquareAd.id)) {
      sessionRecordedIds.add(bottomLargeSquareAd.id);
      shownIds.push(bottomLargeSquareAd.id);
    }
    if (activePopupAd && !sessionRecordedIds.has(activePopupAd.id)) {
      sessionRecordedIds.add(activePopupAd.id);
      shownIds.push(activePopupAd.id);
    }
    if (shownIds.length > 0) {
      recordViews(shownIds);
    }
  }, [bottomLargeSquareAd?.id, activePopupAd?.id]);

  // 3-second countdown + smooth fade/scale entrance on popup ad
  useEffect(() => {
    if (!readyToShow || !activePopupAd) {
      setPopupCountdown(CLOSE_DELAY_SEC);
      return;
    }
    popupOpacity.setValue(0);
    popupScale.setValue(0.92);
    Animated.parallel([
      Animated.timing(popupOpacity, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(popupScale, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    setPopupCountdown(CLOSE_DELAY_SEC);
    const interval = setInterval(() => {
      setPopupCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [readyToShow, activePopupAd?.id, popupOpacity, popupScale]);

  // 3-second countdown before showing close button on bottom ad
  useEffect(() => {
    if (!bottomLargeSquareAd) {
      setBottomCountdown(CLOSE_DELAY_SEC);
      return;
    }
    setBottomCountdown(CLOSE_DELAY_SEC);
    const interval = setInterval(() => {
      setBottomCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [bottomLargeSquareAd?.id]);

  const closeAd = (id: string) => {
    sessionClosedIds = { ...sessionClosedIds, [id]: true };
    setClosedIds((prev) => ({ ...prev, [id]: true }));
  };

  const openAdLink = (url?: string | null) => {
    const trimmed = url?.trim();
    if (!trimmed) return;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    Linking.openURL(normalized).catch((err) => {
      console.warn('Failed to open ad link:', normalized, err);
    });
  };

  const renderMedia = (ad: Advertisement, muted: boolean) => {
    if (!ad.mediaUrl) return null;
    if (ad.mediaType === 'VIDEO') {
      return (
        <Video
          source={{ uri: ad.mediaUrl }}
          style={styles.videoPlayer}
          resizeMode="contain"
          repeat
          muted={muted}
          paused={false}
          playInBackground={false}
          playWhenInactive={false}
          controls={false}
          disableFocus
          onError={() => {}}
        />
      );
    }
    return <ResilientAdImage uri={ad.mediaUrl} adId={ad.id} title={ad.title} />;
  };

  const bottomClearance = 0;
  const showBottomAd = !!(readyToShow && bottomLargeSquareAd && bottomLargeSquareAd.mediaUrl);
  const showPopupAd = !!(readyToShow && activePopupAd && activePopupAd.mediaUrl);

  const popupFormat = activePopupAd?.displayFormat || 'RECTANGLE';
  const popupContainerStyle =
    popupFormat === 'CIRCLE'
      ? styles.popupCircle
      : popupFormat === 'SQUARE'
        ? styles.popupSquare
        : popupFormat === 'RECTANGLE'
          ? styles.popupRectangle
          : styles.popupFullPage;

  return (
    <View collapsable={false}>
      {/* Centered BOTTOM_LARGE_SQUARE Poster */}
      {showBottomAd && bottomLargeSquareAd && (
        <View style={[styles.bottomCenteredWrap, { marginBottom: bottomClearance }]}>
          <View style={styles.bottomLargeSquareCard}>
            <View style={styles.posterTouchable} pointerEvents="none">
              {renderMedia(bottomLargeSquareAd, true)}
            </View>
            {!!bottomLargeSquareAd.linkUrl && (
              <Pressable
                style={styles.clickOverlay}
                onPress={() => openAdLink(bottomLargeSquareAd.linkUrl)}
              />
            )}
            <TouchableOpacity
              style={styles.bottomCloseBtn}
              activeOpacity={bottomCountdown === 0 ? 0.85 : 1}
              disabled={bottomCountdown > 0}
              onPress={() => closeAd(bottomLargeSquareAd.id)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text
                style={
                  bottomCountdown === 0 ? styles.bottomCloseBtnText : styles.bottomCountdownText
                }
              >
                {bottomCountdown === 0 ? '×' : bottomCountdown}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Full-Page Centered Overlay for CIRCLE, SQUARE, RECTANGLE, and FULL_PAGE */}
      <Modal
        visible={showPopupAd}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (activePopupAd && popupCountdown === 0) closeAd(activePopupAd.id);
        }}
      >
        <View style={styles.modalBackdrop}>
          {showPopupAd && activePopupAd && (
            <Animated.View
              style={[
                styles.popupFrameWrap,
                { opacity: popupOpacity, transform: [{ scale: popupScale }] },
              ]}
            >
              <View style={popupContainerStyle}>
                <View style={styles.posterTouchable} pointerEvents="none">
                  {renderMedia(activePopupAd, false)}
                </View>
                {!!activePopupAd.linkUrl && (
                  <Pressable
                    style={styles.clickOverlay}
                    onPress={() => openAdLink(activePopupAd.linkUrl)}
                  />
                )}
              </View>

              <TouchableOpacity
                style={styles.closeBtn}
                activeOpacity={popupCountdown === 0 ? 0.85 : 1}
                disabled={popupCountdown > 0}
                onPress={() => closeAd(activePopupAd.id)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={popupCountdown === 0 ? styles.closeBtnText : styles.countdownText}>
                  {popupCountdown === 0 ? '×' : popupCountdown}
                </Text>
              </TouchableOpacity>
            </Animated.View>
          )}
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  posterImage: {
    width: '100%',
    height: '100%',
  },
  adFallbackWrap: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: '#F1F5F9',
  },
  adFallbackTitle: {
    color: '#052333',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  adFallbackDebug: {
    marginTop: 6,
    color: '#64748B',
    fontSize: 11,
    textAlign: 'center',
  },
  videoPlayer: {
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
  },
  posterTouchable: {
    width: '100%',
    height: '100%',
  },
  clickOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 10,
    backgroundColor: 'transparent',
  },

  // Bottom Large Square (full width)
  bottomCenteredWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 0,
  },
  bottomLargeSquareCard: {
    position: 'relative',
    width: '100%',
    height: BOTTOM_LARGE_SQUARE_HEIGHT,
    backgroundColor: '#FFFFFF',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#D9E2E8',
    overflow: 'hidden',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
  },
  bottomCloseBtn: {
    position: 'absolute',
    top: 6,
    right: 8,
    zIndex: 15,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(5, 35, 51, 0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomCloseBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 18,
  },
  bottomCountdownText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },

  // Full-Page Modal Backdrop
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 35, 51, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  popupFrameWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    position: 'absolute',
    top: -14,
    right: -10,
    zIndex: 20,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#052333',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
  },
  closeBtnText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 24,
  },
  countdownText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },

  // Popup shapes
  popupCircle: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    borderWidth: 3,
    borderColor: '#0B96CD',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    elevation: 10,
  },
  popupSquare: {
    width: SQUARE_SIZE,
    height: SQUARE_SIZE,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    elevation: 10,
  },
  popupRectangle: {
    width: RECT_WIDTH,
    height: RECT_HEIGHT,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    elevation: 10,
  },
  popupFullPage: {
    width: SCREEN_WIDTH - 36,
    height: SCREEN_HEIGHT * 0.76,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    elevation: 10,
  },
});

export default AdTicker;
