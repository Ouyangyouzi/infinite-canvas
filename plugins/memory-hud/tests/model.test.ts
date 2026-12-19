import assert from "node:assert/strict";
import test from "node:test";
import {
    FALLBACK_COMFY_URL,
    cleanNoticeText,
    cleanPayload,
    comfyProxyUrl,
    formatGigabytes,
    formatReleased,
    formatUsage,
    memoryLevel,
    parseSystemStats,
    percentOf,
    pickComfyBaseUrl,
    prettyDeviceName,
    releasedBytes,
    scopeReleasedBytes,
    type MemoryStats,
} from "../src/model";

const GIB = 1024 ** 3;

test("解析 ComfyUI 的 /system_stats（内存 + 单卡显存）", () => {
    const stats = parseSystemStats({
        system: { ram_total: 32 * GIB, ram_free: 12 * GIB },
        devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4070 Ti SUPER : cudaMallocAsync", type: "cuda", index: 0, vram_total: 16 * GIB, vram_free: 4 * GIB }],
    });
    assert.ok(stats);
    assert.equal(stats.ram.used, 20 * GIB);
    assert.equal(stats.ram.total, 32 * GIB);
    assert.ok(stats.vram);
    assert.equal(stats.vram.used, 12 * GIB);
    assert.equal(stats.vram.total, 16 * GIB);
    assert.deepEqual(stats.devices, ["NVIDIA GeForce RTX 4070 Ti SUPER"]);
});

test("多卡显存合计，无显卡信息时 vram 为 null", () => {
    const multi = parseSystemStats({
        system: { ram_total: 64 * GIB, ram_free: 64 * GIB },
        devices: [
            { name: "cuda:0 A", vram_total: 16 * GIB, vram_free: 8 * GIB },
            { name: "cuda:1 B", vram_total: 24 * GIB, vram_free: 6 * GIB },
            { name: "cpu", vram_total: 0, vram_free: 0 },
        ],
    });
    assert.ok(multi && multi.vram);
    assert.equal(multi.vram.total, 40 * GIB);
    assert.equal(multi.vram.used, 26 * GIB);
    assert.equal(multi.ram.used, 0);
    assert.deepEqual(multi.devices, ["A", "B"]);

    const noGpu = parseSystemStats({ system: { ram_total: 16 * GIB, ram_free: 8 * GIB }, devices: [] });
    assert.ok(noGpu);
    assert.equal(noGpu.vram, null);
});

test("异常输入返回 null，不抛错", () => {
    assert.equal(parseSystemStats(null), null);
    assert.equal(parseSystemStats({}), null);
    assert.equal(parseSystemStats({ system: { ram_total: 0, ram_free: 0 } }), null);
    assert.equal(parseSystemStats({ system: { ram_total: "x", ram_free: 1 } }), null);
    // free 大于 total 时占用按 0 处理
    const odd = parseSystemStats({ system: { ram_total: 10 * GIB, ram_free: 99 * GIB } });
    assert.equal(odd?.ram.used, 0);
});

test("百分比、档位与显示文本", () => {
    assert.equal(percentOf({ used: 20 * GIB, total: 32 * GIB }), 63);
    assert.equal(percentOf({ used: 0, total: 0 }), 0);
    assert.equal(percentOf({ used: 99 * GIB, total: 32 * GIB }), 100);
    assert.equal(memoryLevel(79), "ok");
    assert.equal(memoryLevel(80), "warn");
    assert.equal(memoryLevel(91), "warn");
    assert.equal(memoryLevel(92), "danger");
    assert.equal(formatGigabytes(20.75 * GIB), "20.8");
    assert.equal(formatUsage({ used: 20.75 * GIB, total: 31.8 * GIB }), "20.8 / 31.8 GB");
    assert.equal(formatReleased(8.24 * GIB), "8.2 GB");
    assert.equal(formatReleased(512 * 1024 * 1024), "512 MB");
    assert.equal(formatReleased(0), "1 MB");
    assert.equal(prettyDeviceName("cuda:0 NVIDIA GeForce RTX 4070 Ti SUPER : cudaMallocAsync"), "NVIDIA GeForce RTX 4070 Ti SUPER");
});

test("对比清理前后释放量（内存 + 显存）", () => {
    const before: MemoryStats = { ram: { used: 20 * GIB, total: 32 * GIB }, vram: { used: 12 * GIB, total: 16 * GIB }, devices: [] };
    const after: MemoryStats = { ram: { used: 14 * GIB, total: 32 * GIB }, vram: { used: 4 * GIB, total: 16 * GIB }, devices: [] };
    assert.equal(releasedBytes(before, after), 14 * GIB);
    // 增加不算释放
    assert.equal(releasedBytes(after, before), 0);
    // 前后任一缺少显存数据时只比较内存
    const noVram: MemoryStats = { ram: { used: 15 * GIB, total: 32 * GIB }, vram: null, devices: [] };
    assert.equal(releasedBytes(before, noVram), 5 * GIB);
    assert.equal(releasedBytes(noVram, noVram), 0);
});

test("同源代理地址拼接", () => {
    assert.equal(comfyProxyUrl("http://127.0.0.1:8188", "/system_stats"), "/api/network?url=http%3A%2F%2F127.0.0.1%3A8188%2Fsystem_stats");
    assert.equal(comfyProxyUrl("http://127.0.0.1:8188/", "free"), "/api/network?url=http%3A%2F%2F127.0.0.1%3A8188%2Ffree");
    assert.equal(comfyProxyUrl("http://127.0.0.1:8188/comfy", "/system_stats"), "/api/network?url=http%3A%2F%2F127.0.0.1%3A8188%2Fcomfy%2Fsystem_stats");
});

test("单独清理显存 / 单独清理内存的 /free 请求体", () => {
    assert.deepEqual(cleanPayload("all"), { unload_models: true, free_memory: true });
    assert.deepEqual(cleanPayload("vram"), { unload_models: true, free_memory: false });
    assert.deepEqual(cleanPayload("ram"), { unload_models: false, free_memory: true });
});

test("按清理范围只统计对应指标的释放量", () => {
    const before: MemoryStats = { ram: { used: 20 * GIB, total: 32 * GIB }, vram: { used: 12 * GIB, total: 16 * GIB }, devices: [] };
    const after: MemoryStats = { ram: { used: 14 * GIB, total: 32 * GIB }, vram: { used: 4 * GIB, total: 16 * GIB }, devices: [] };
    assert.equal(scopeReleasedBytes("all", before, after), 14 * GIB);
    assert.equal(scopeReleasedBytes("vram", before, after), 8 * GIB);
    assert.equal(scopeReleasedBytes("ram", before, after), 6 * GIB);
    // 只清理内存时显存没变：显存范围记 0；前后缺少显存数据时也记 0
    const ramOnly: MemoryStats = { ram: { used: 15 * GIB, total: 32 * GIB }, vram: { used: 12 * GIB, total: 16 * GIB }, devices: [] };
    assert.equal(scopeReleasedBytes("ram", before, ramOnly), 5 * GIB);
    assert.equal(scopeReleasedBytes("vram", before, ramOnly), 0);
    assert.equal(scopeReleasedBytes("vram", before, { ...after, vram: null }), 0);
});

test("清理完成提示按范围显示", () => {
    assert.equal(cleanNoticeText("all", 14 * GIB), "已释放 14.0 GB");
    assert.equal(cleanNoticeText("vram", 8.2 * GIB), "已释放 8.2 GB 显存");
    assert.equal(cleanNoticeText("ram", 512 * 1024 ** 2), "已释放 512 MB 内存");
    // 释放量太小：不报噪声数字
    assert.equal(cleanNoticeText("all", 0), "已清理");
    assert.equal(cleanNoticeText("vram", 4 * 1024 ** 2), "已清理显存");
    assert.equal(cleanNoticeText("ram", 16 * 1024 ** 2), "已清理内存");
});

test("从 /api/channels 里识别本机 ComfyUI 渠道", () => {
    const comfy = {
        channels: [
            { id: "a", name: "Agent", baseUrl: "http://127.0.0.1:3425/v1", groups: [{ models: [{ name: "gpt", capability: "text", scriptId: "openai-chat" }] }] },
            { id: "b", name: "ComfyUI", baseUrl: "http://127.0.0.1:8188", groups: [{ models: [{ name: "Tela-H3", scriptId: "tela-h3:video" }, { name: "MOSS", scriptId: "moss:image" }] }] },
        ],
    };
    assert.equal(pickComfyBaseUrl(comfy), "http://127.0.0.1:8188");

    // 只有本机根路径渠道时也取它（去掉末尾斜杠）
    const localOnly = { channels: [{ baseUrl: "http://localhost:18188/", groups: [] }] };
    assert.equal(pickComfyBaseUrl(localOnly), "http://localhost:18188");

    // 没有 ComfyUI 特征时优先本机根路径渠道，不选 /v1 这类带路径的渠道
    const unknown = { channels: [{ baseUrl: "http://127.0.0.1:3425/v1", groups: [] }, { baseUrl: "http://127.0.0.1:9000", groups: [] }] };
    assert.equal(pickComfyBaseUrl(unknown), "http://127.0.0.1:9000");

    // 奇形怪状的输入一律回退
    assert.equal(pickComfyBaseUrl(null), FALLBACK_COMFY_URL);
    assert.equal(pickComfyBaseUrl({ channels: "nope" }), FALLBACK_COMFY_URL);
    assert.equal(pickComfyBaseUrl({ channels: [{ baseUrl: "ftp://127.0.0.1:8188" }, { baseUrl: "not a url" }] }), FALLBACK_COMFY_URL);
    assert.equal(FALLBACK_COMFY_URL, "http://127.0.0.1:8188");
});
