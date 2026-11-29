// Connectivity signal for the offline banner. NetInfo is the Expo-recommended
// source; this hook is the ONLY reader so the app has one truth about "am I
// offline". Treated as offline when there is no connection OR the internet is
// not reachable (wifi-without-internet still shows the banner — an API call
// would fail anyway).
import { useEffect, useState } from 'react';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';

function isOffline(state: NetInfoState): boolean {
  return !(state.isConnected && state.isInternetReachable !== false);
}

/**
 * Register a one-shot callback for "connectivity came back". Used to replay the
 * offline queues (FR-1.8) without waiting for the next app launch. NetInfo
 * fires the listener on every change; we only invoke when we transition from
 * offline → online.
 */
export function onReconnect(cb: () => void): () => void {
  let wasOffline: boolean | null = null;
  const sub = NetInfo.addEventListener((state) => {
    const nowOffline = isOffline(state);
    if (wasOffline === true && !nowOffline) cb();
    wasOffline = nowOffline;
  });
  return sub;
}

export function useIsOffline(): boolean {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let mounted = true;
    const sub = NetInfo.addEventListener((state) => {
      if (mounted) setOffline(isOffline(state));
    });
    void NetInfo.fetch().then((state) => {
      if (mounted) setOffline(isOffline(state));
    });
    return () => {
      mounted = false;
      sub();
    };
  }, []);

  return offline;
}
