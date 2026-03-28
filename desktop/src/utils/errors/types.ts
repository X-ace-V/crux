// utils/errors/types.ts

export type ErrorSeverity = 'error' | 'warning';

export interface ClassifiedError {
  title: string;
  message: string;
  severity: ErrorSeverity;
  raw: string;
}

export type ErrorEntry = {
  title: string;
  message: string;
  severity: ErrorSeverity;
};
