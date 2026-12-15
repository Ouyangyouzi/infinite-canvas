import { StorageError } from "@infinite-canvas/shared/storage-data";

let error: StorageError | null = null;
let disconnected = false;
const listeners = new Set<() => void>();
const connectedListeners = new Set<() => void>();
export function reportStorageError(reason: unknown) {
    disconnected = true;
    error = reason instanceof StorageError ? reason : new StorageError("STORAGE_UNAVAILABLE");
    listeners.forEach((listener) => listener());
}
export function reportStorageConnected() {
    const wasDisconnected = disconnected;
    disconnected = false;
    if (error) {
        error = null;
        listeners.forEach((listener) => listener());
    }
    if (wasDisconnected) connectedListeners.forEach((listener) => listener());
}
export function getStorageError() { return error; }
export function subscribeStorageError(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
export function subscribeStorageConnected(listener: () => void) {
    connectedListeners.add(listener);
    return () => { connectedListeners.delete(listener); };
}
