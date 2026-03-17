import axios from 'axios';

export const API_BASE_URL = import.meta.env.VITE_API_URL;
export const API_ORIGIN = new URL(API_BASE_URL).origin;

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 30000,
});

export default api;
