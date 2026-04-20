/** Activity API — per-day user message counts backing the Settings heatmap. */

import api from './axiosClient';

export interface DailyActivity {
  day: string; // YYYY-MM-DD (local date from ISO timestamp)
  count: number;
}

export interface ActivityResponse {
  days: number;
  activity: DailyActivity[];
}

export const getDailyActivity = async (days?: number): Promise<ActivityResponse> => {
  const { data } = await api.get<ActivityResponse>('/activity/daily', {
    params: days ? { days } : undefined,
  });
  return {
    days: data.days,
    activity: Array.isArray(data.activity) ? data.activity : [],
  };
};
