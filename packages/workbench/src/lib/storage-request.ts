import { StorageError } from "@infinite-canvas/shared/storage-data";

const RETRY_TIMEOUT_MS = 5000;
const RETRY_INTERVAL_MS = 350;

function wait(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", abort);
            resolve();
        }, ms);
        const abort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        signal?.addEventListener("abort", abort, { once: true });
    });
}

export async function requestStorage(path: string, init?: RequestInit, allowNotFound = false) {
    const method = (init?.method || "GET").toUpperCase();
    const retryable = method === "GET" || method === "PUT";
    const deadline = Date.now() + RETRY_TIMEOUT_MS;
    for (;;) {
        try {
            const response = await fetch(path, init);
            if (!response.ok && !(allowNotFound && response.status === 404)) {
                if (retryable && [502, 503, 504].includes(response.status) && Date.now() < deadline) {
                    await wait(RETRY_INTERVAL_MS, init?.signal ?? undefined);
                    continue;
                }
                if (response.status === 400) {
                    const body = await response.json().catch(() => null);
                    const code = body?.error?.code;
                    if (code === "STORAGE_FILE_EXISTS" || code === "STORAGE_INVALID" || code === "STORAGE_WORK_TIME_MISSING" || code === "STORAGE_CHAT_PROJECT_MISSING" || code === "STORAGE_CHAT_DELETED") throw new StorageError(code);
                }
                throw new StorageError("STORAGE_UNAVAILABLE");
            }
            return response;
        } catch (error) {
            init?.signal?.throwIfAborted();
            if (retryable && !(error instanceof StorageError) && Date.now() < deadline) {
                await wait(RETRY_INTERVAL_MS, init?.signal ?? undefined);
                continue;
            }
            throw error instanceof StorageError ? error : new StorageError("STORAGE_UNAVAILABLE");
        }
    }
}
