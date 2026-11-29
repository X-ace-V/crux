/** Settings profile API — preferred name + user-declared work/preferences.
 *  Full name is NOT part of this endpoint — the frontend sources it from
 *  the signup record via getSession() and renders it read-only. */

import api from './axiosClient';

export interface SettingsProfile {
  preferredName: string;
  workFunction: string;
  /** Free-text "tell Crux about yourself" — persisted to SOUL.md. */
  soul: string;
}

export const getSettingsProfile = async (): Promise<SettingsProfile> => {
  const { data } = await api.get<SettingsProfile>('/settings/profile');
  return {
    preferredName: data.preferredName ?? '',
    workFunction: data.workFunction ?? '',
    soul: data.soul ?? '',
  };
};

export const saveSettingsProfile = async (
  profile: SettingsProfile,
): Promise<{ success: boolean; written: number; attempted: number }> => {
  const { data } = await api.put('/settings/profile', profile);
  return data;
};
