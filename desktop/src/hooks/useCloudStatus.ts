import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../api/axiosClient';
import { useUser } from '../context/UserContext';

// Polls the backend for whether the user's paired Crux Cloud (self-hosted on a
// VPS) is connected/online. Drives the Local/Cloud selector visibility in the
// chat input box — the selector only appears when a cloud is connected.
//
// `cloudOnline` mirrors GET /api/cloud/status → { cloudOnline } (true when the
// container has reported itself to the hosted bridge). Same endpoint/cadence
// RemoteSettings already uses.
const CLOUD_STATUS_POLL_MS = 20_000;

export interface CloudStatus {
  cloudOnline: boolean;
  loading: boolean;
}

export const useCloudStatus = (): CloudStatus => {
  const { authActive } = useUser();
  const [cloudOnline, setCloudOnline] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/cloud/status');
      setCloudOnline(!!data?.cloudOnline);
    } catch {
      setCloudOnline(false);
    } finally {
      setLoading(false);
    }
  }, []);

  // Signed out (overlay window outlives logout) → don't poll with revoked
  // credentials; report offline so cloud-gated UI hides.
  useEffect(() => {
    if (!authActive) {
      setCloudOnline(false);
      setLoading(false);
      return;
    }
    load();
    const timer = setInterval(load, CLOUD_STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [load, authActive]);

  // Stable reference: only a real change to cloudOnline/loading produces a new
  // object, so consumers (and their effects/memos) don't churn every render.
  // Polls that return the same status are no-ops (setState bails on equal values).
  return useMemo(() => ({ cloudOnline, loading }), [cloudOnline, loading]);
};

export default useCloudStatus;
