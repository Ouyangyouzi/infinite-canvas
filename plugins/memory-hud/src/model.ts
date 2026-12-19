/** 内存 / 显存监控的纯数据逻辑，不依赖 DOM，可直接单测。 */

export const FALLBACK_COMFY_URL = "http://127.0.0.1:8188";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

/** ComfyUI 在「设置 → 渠道」里的模型脚本前缀，用来在多个渠道中认出 ComfyUI 渠道。 */
const COMFY_SCRIPT_PREFIX = /^(?:tela-h3|moss|h3-image-tela)(?::|$)/;

export type MemoryUsage = { used: number; total: number };

export type MemoryStats = {
    /** 物理内存（ComfyUI 通过 psutil 读取的系统级内存）。 */
    ram: MemoryUsage;
    /** 所有可见 CUDA 设备的显存合计；ComfyUI 没有显卡信息时为 null。 */
    vram: MemoryUsage | null;
    devices: string[];
};

export type MemoryLevel = "ok" | "warn" | "danger";

/** 清理范围：all = 显存 + 内存，vram = 仅清理显存，ram = 仅清理内存。 */
export type CleanScope = "all" | "vram" | "ram";
export type CleanPayload = { unload_models: boolean; free_memory: boolean };

/** 默认认为有意义的释放量（低于它只提示「已清理」，不显示「已释放 1 MB」之类噪声）。 */
export const MIN_REPORTED_FREED = 32 * MIB;

function finiteNumber(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function usageOf(total: number, free: number): MemoryUsage {
    const safeTotal = Math.max(0, total);
    const used = Math.min(safeTotal, Math.max(0, safeTotal - Math.max(0, free)));
    return { used, total: safeTotal };
}

/** 去掉 `cuda:0 ` 前缀与 `: cudaMallocAsync` 后缀，只留下可读的显卡名。 */
export function prettyDeviceName(raw: string): string {
    const cleaned = raw
        .replace(/^cuda:\d+\s+/i, "")
        .replace(/\s*:\s*[a-z]*mallocasync\s*$/i, "")
        .replace(/\s+/g, " ")
        .trim();
    return cleaned || raw;
}

/** 解析 ComfyUI GET /system_stats 的返回值。字段缺失或格式不对时返回 null。 */
export function parseSystemStats(payload: unknown): MemoryStats | null {
    if (!payload || typeof payload !== "object") return null;
    const root = payload as { system?: unknown; devices?: unknown };
    const system = root.system && typeof root.system === "object" ? root.system as Record<string, unknown> : null;
    if (!system) return null;
    const ramTotal = finiteNumber(system.ram_total);
    const ramFree = finiteNumber(system.ram_free);
    if (ramTotal === undefined || ramTotal <= 0 || ramFree === undefined) return null;

    let vramTotal = 0;
    let vramFree = 0;
    const devices: string[] = [];
    if (Array.isArray(root.devices)) {
        for (const raw of root.devices) {
            if (!raw || typeof raw !== "object") continue;
            const device = raw as Record<string, unknown>;
            const total = finiteNumber(device.vram_total);
            const free = finiteNumber(device.vram_free);
            if (total === undefined || total <= 0 || free === undefined) continue;
            vramTotal += total;
            vramFree += free;
            if (typeof device.name === "string" && device.name.trim()) devices.push(prettyDeviceName(device.name.trim()));
        }
    }

    return {
        ram: usageOf(ramTotal, ramFree),
        vram: vramTotal > 0 ? usageOf(vramTotal, vramFree) : null,
        devices,
    };
}

/** 占用百分比（四舍五入到整数，夹在 0–100）。 */
export function percentOf(usage: MemoryUsage): number {
    if (!(usage.total > 0)) return 0;
    return Math.max(0, Math.min(100, Math.round((usage.used / usage.total) * 100)));
}

/** 进度条配色档位：80% 起提醒，92% 起告警。 */
export function memoryLevel(percent: number): MemoryLevel {
    if (percent >= 92) return "danger";
    if (percent >= 80) return "warn";
    return "ok";
}

/** 以二进制 GB 显示，保留 1 位小数，例如 20.8。 */
export function formatGigabytes(bytes: number): string {
    return (Math.max(0, bytes) / GIB).toFixed(1);
}

/** 「已用 / 总量」文本，例如 `20.8 / 31.8 GB`。 */
export function formatUsage(usage: MemoryUsage): string {
    return `${formatGigabytes(usage.used)} / ${formatGigabytes(usage.total)} GB`;
}

/** 展示本次释放量：≥1 GB 用 GB，否则用 MB。 */
export function formatReleased(bytes: number): string {
    const safe = Math.max(0, bytes);
    if (safe >= GIB) return `${(safe / GIB).toFixed(1)} GB`;
    return `${Math.max(1, Math.round(safe / MIB))} MB`;
}

/** 清理前后对比，计算内存与显存合计减少了多少字节（只统计减少，不统计波动增加）。 */
export function releasedBytes(before: MemoryStats, after: MemoryStats): number {
    let freed = Math.max(0, before.ram.used - after.ram.used);
    if (before.vram && after.vram) freed += Math.max(0, before.vram.used - after.vram.used);
    return freed;
}

/**
 * ComfyUI POST /free 的两个标志：
 * - unload_models：卸载已加载的模型（释放显存），工作线程随后执行 GC 与 soft_empty_cache；
 * - free_memory：清空执行缓存（e.reset()）、GC 与 soft_empty_cache，已加载模型保持不动（回收内存）。
 */
export function cleanPayload(scope: CleanScope): CleanPayload {
    if (scope === "vram") return { unload_models: true, free_memory: false };
    if (scope === "ram") return { unload_models: false, free_memory: true };
    return { unload_models: true, free_memory: true };
}

/** 按清理范围只统计对应指标的减少量。 */
export function scopeReleasedBytes(scope: CleanScope, before: MemoryStats, after: MemoryStats): number {
    if (scope === "vram") return before.vram && after.vram ? Math.max(0, before.vram.used - after.vram.used) : 0;
    if (scope === "ram") return Math.max(0, before.ram.used - after.ram.used);
    return releasedBytes(before, after);
}

/** 清理完成后的按钮提示：有释放量显示「已释放 X GB [显存/内存]」，否则显示「已清理 [显存/内存]」。 */
export function cleanNoticeText(scope: CleanScope, freedBytes: number, minReported = MIN_REPORTED_FREED): string {
    const suffix = scope === "vram" ? " 显存" : scope === "ram" ? " 内存" : "";
    if (freedBytes >= minReported) return `已释放 ${formatReleased(freedBytes)}${suffix}`;
    if (scope === "vram") return "已清理显存";
    if (scope === "ram") return "已清理内存";
    return "已清理";
}

/** 通过画布本地服务的同源代理访问 ComfyUI，避免浏览器跨域限制。 */
export function comfyProxyUrl(baseUrl: string, path: string): string {
    const base = baseUrl.replace(/\/+$/, "");
    const suffix = path.startsWith("/") ? path : `/${path}`;
    return `/api/network?url=${encodeURIComponent(base + suffix)}`;
}

/**
 * 从 GET /api/channels 的返回值里找出本机 ComfyUI 的地址：
 * 优先认带 tela-h3 / moss / h3-image-tela 模型脚本的渠道，其次取本机根路径渠道，最后回退默认 127.0.0.1:8188。
 */
export function pickComfyBaseUrl(payload: unknown, fallback = FALLBACK_COMFY_URL): string {
    if (!payload || typeof payload !== "object") return fallback;
    const channels = (payload as { channels?: unknown }).channels;
    if (!Array.isArray(channels)) return fallback;

    const candidates: Array<{ baseUrl: string; comfy: boolean; localRoot: boolean }> = [];
    for (const raw of channels) {
        if (!raw || typeof raw !== "object") continue;
        const channel = raw as Record<string, unknown>;
        if (typeof channel.baseUrl !== "string") continue;
        let url: URL;
        try {
            url = new URL(channel.baseUrl);
        } catch {
            continue;
        }
        if (url.protocol !== "http:" && url.protocol !== "https:") continue;

        let comfy = false;
        if (Array.isArray(channel.groups)) {
            for (const rawGroup of channel.groups) {
                if (!rawGroup || typeof rawGroup !== "object") continue;
                const models = (rawGroup as Record<string, unknown>).models;
                if (!Array.isArray(models)) continue;
                for (const rawModel of models) {
                    if (!rawModel || typeof rawModel !== "object") continue;
                    const scriptId = (rawModel as Record<string, unknown>).scriptId;
                    if (typeof scriptId === "string" && COMFY_SCRIPT_PREFIX.test(scriptId)) comfy = true;
                }
            }
        }
        const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
        const path = url.pathname.replace(/\/+$/, "");
        candidates.push({ baseUrl: url.origin + path, comfy, localRoot: local && path === "" });
    }

    const picked = candidates.find((item) => item.comfy && item.localRoot)
        ?? candidates.find((item) => item.comfy)
        ?? candidates.find((item) => item.localRoot);
    return picked?.baseUrl ?? fallback;
}
