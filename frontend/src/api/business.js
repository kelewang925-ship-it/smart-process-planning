import { request } from './client';

export const localDataMode = import.meta.env.VITE_DATA_SOURCE !== 'api';
const BUSINESS_CHANGE = 'smart-process:business-change';

export function subscribeBusinessChanges(callback) {
  const listener = event => callback(event.detail);
  window.addEventListener(BUSINESS_CHANGE, listener);
  return () => window.removeEventListener(BUSINESS_CHANGE, listener);
}

export function businessRequest(endpoint, { role, data, signal, headers, stream, binary } = {}) {
  const separator = endpoint.indexOf(' ');
  const method = endpoint.slice(0, separator);
  const path = endpoint.slice(separator + 1);
  const requestHeaders = method === 'POST' && path.endsWith('/deliveries')
    ? { 'Idempotency-Key': window.crypto.randomUUID(), ...headers } : headers;
  const response = request(path, {
    role, method, signal, headers: requestHeaders, stream, binary,
    ...(data === undefined ? {} : { body: data instanceof window.FormData ? data : JSON.stringify(data) }),
  });
  if (method === 'GET' || stream || path.endsWith('/cad-preview') || path === '/tasks/planning-sources/preview') return response;
  return response.then(payload => {
    window.dispatchEvent(new window.CustomEvent(BUSINESS_CHANGE, { detail: path }));
    return payload;
  });
}

export function itemsOf(payload) {
  return Array.isArray(payload) ? payload : payload?.items ?? [];
}

