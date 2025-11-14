import type { RequestMessage } from '../types/messages';

export interface RuntimeSuccess<T> {
  ok: true;
  data: T;
}

export interface RuntimeError {
  ok: false;
  error: string;
}

export type RuntimeResponse<T> = RuntimeSuccess<T> | RuntimeError;

export function sendRuntimeMessage<T>(message: RequestMessage): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!chrome?.runtime?.sendMessage) {
      reject(new Error('Chrome runtime unavailable'));
      return;
    }
    chrome.runtime.sendMessage(message, (response?: RuntimeResponse<T>) => {
      const error = chrome.runtime.lastError;
      if (error) {
        console.error('Runtime error', error);
        reject(error);
        return;
      }
      if (!response) {
        reject(new Error('No response from background'));
        return;
      }
      if (response.ok) {
        resolve(response.data);
      } else {
        console.error('Runtime error', JSON.stringify(response));
        reject(new Error(response.error));
      }
    });
  });
}


