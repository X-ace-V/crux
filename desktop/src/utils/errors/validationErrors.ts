// utils/errors/validationErrors.ts
import type { ErrorEntry } from './types';

export const validationErrors: Record<string, ErrorEntry> = {
  INVALID_PROVIDER:        { title: 'Invalid Provider', message: 'Selected provider is not valid.', severity: 'error' },
  MESSAGE_REQUIRED:        { title: 'Message Required', message: 'Enter a message.', severity: 'error' },
  PROVIDER_MODEL_REQUIRED: { title: 'Model Not Selected', message: 'Select a model first.', severity: 'error' },
  FILE_REQUIRED:           { title: 'File Required', message: 'Upload a file.', severity: 'error' },
  FILE_TOO_LARGE:          { title: 'File Too Large', message: 'File exceeds size limit.', severity: 'error' },
  FILE_TYPE_INVALID:       { title: 'Invalid File Type', message: 'File type not supported.', severity: 'error' },
};
