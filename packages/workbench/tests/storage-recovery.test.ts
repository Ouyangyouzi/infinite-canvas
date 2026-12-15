import assert from "node:assert/strict";
import test from "node:test";
import { StorageError } from "@infinite-canvas/shared/storage-data";
import { createMemoryCollection, createMemoryStorage } from "./helpers/storage";
import { initializeStorage } from "../src/services/storage/runtime";
import { getStorageError, reportStorageConnected, reportStorageError, subscribeStorageConnected, subscribeStorageError } from "../src/services/storage/status";
import { requestStorage } from "../src/lib/storage-request";

initializeStorage(createMemoryStorage());
const { createCanvasStore } = await import("../src/stores/canvas/use-canvas-store");

async function waitFor(predicate: () => boolean, timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() >= deadline) throw new Error("condition timed out");
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

test("存储重新连接后清除错误并通知补保存", () => {
    const events: string[] = [];
    const stopError = subscribeStorageError(() => events.push("error"));
    const stopConnected = subscribeStorageConnected(() => events.push("connected"));
    reportStorageError(new StorageError("STORAGE_UNAVAILABLE"));
    assert.ok(getStorageError());
    reportStorageConnected();
    stopError();
    stopConnected();
    assert.equal(getStorageError(), null);
    assert.deepEqual(events, ["error", "error", "connected"]);
});

test("本地服务重连后自动重试失败的画布保存", async () => {
    const backing = createMemoryCollection();
    let failing = true;
    const projects = {
        ...backing,
        async setItem<T>(key: string, value: T) {
            if (failing) throw new StorageError("STORAGE_UNAVAILABLE");
            return backing.setItem(key, value);
        },
    };
    const store = createCanvasStore(projects, createMemoryCollection());
    await store.getState().load();
    const id = store.getState().importProject({ nodes: [] });
    await assert.rejects(store.getState().flush(id));
    assert.equal(store.getState().saveStatus[id], "error");

    failing = false;
    reportStorageError(new StorageError("STORAGE_UNAVAILABLE"));
    reportStorageConnected();
    await waitFor(() => store.getState().saveStatus[id] === "saved");
    assert.ok(await backing.getItem(id));
});

test("存储读取和保存请求在短暂断线时自动重试", async (t) => {
    const original = globalThis.fetch;
    let attempts = 0;
    globalThis.fetch = async () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError("fetch failed");
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    };
    t.after(() => { globalThis.fetch = original; });

    const response = await requestStorage("/api/storage/projects/test", { method: "PUT", body: "{}" });
    assert.equal(response.status, 200);
    assert.equal(attempts, 2);
});
