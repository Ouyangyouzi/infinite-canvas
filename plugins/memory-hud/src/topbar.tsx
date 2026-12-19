import { useCallback, useEffect, useRef, useState } from "react";
import {
    FALLBACK_COMFY_URL,
    cleanNoticeText,
    cleanPayload,
    comfyProxyUrl,
    formatUsage,
    memoryLevel,
    parseSystemStats,
    percentOf,
    pickComfyBaseUrl,
    scopeReleasedBytes,
    type CleanScope,
    type MemoryStats,
    type MemoryUsage,
} from "./model";

const POLL_MS = 1_500;
const HIDDEN_POLL_MS = 5_000;
const CHANNEL_REFRESH_MS = 30_000;
const NOTICE_MS = 3_600;
/** 点击清理后依次等待的采样间隔（毫秒）；/free 只投递标志，由 ComfyUI 工作线程异步卸载模型。 */
const CLEAN_SAMPLE_GAPS_MS = [120, 180, 300, 500, 800, 1_200];

type Notice = { text: string; kind: "ok" | "error" };

const CLEAN_BUSY_LABEL: Record<CleanScope, string> = {
    all: "清理中…",
    vram: "清理显存中…",
    ram: "清理内存中…",
};

function sleep(ms: number) {
    return new Promise<void>((resolve) => { window.setTimeout(resolve, ms); });
}

async function readJson(url: string, init?: RequestInit): Promise<unknown> {
    const response = await fetch(url, { cache: "no-store", ...init });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

async function requestStats(baseUrl: string, signal?: AbortSignal): Promise<MemoryStats | null> {
    const payload = await readJson(comfyProxyUrl(baseUrl, "/system_stats"), { signal });
    return parseSystemStats(payload);
}

async function requestBaseUrl(signal?: AbortSignal): Promise<string> {
    try {
        const payload = await readJson("/api/channels", { signal });
        return pickComfyBaseUrl(payload, FALLBACK_COMFY_URL);
    } catch {
        return FALLBACK_COMFY_URL;
    }
}

export function MemoryTopBar() {
    const [stats, setStats] = useState<MemoryStats | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cleaningScope, setCleaningScope] = useState<CleanScope | null>(null);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);

    const aliveRef = useRef(false);
    const statsRef = useRef<MemoryStats | null>(null);
    const baseUrlRef = useRef(FALLBACK_COMFY_URL);
    const baseResolvedAtRef = useRef(0);
    const cleaningRef = useRef(false);
    const noticeTimerRef = useRef(0);
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const firstItemRef = useRef<HTMLButtonElement | null>(null);

    const applyStats = useCallback((next: MemoryStats) => {
        statsRef.current = next;
        setStats(next);
    }, []);

    const resolveBase = useCallback(async (force: boolean, signal?: AbortSignal) => {
        const now = Date.now();
        if (!force && baseResolvedAtRef.current > 0 && now - baseResolvedAtRef.current < CHANNEL_REFRESH_MS) {
            return baseUrlRef.current;
        }
        const base = await requestBaseUrl(signal);
        baseUrlRef.current = base;
        baseResolvedAtRef.current = Date.now();
        return base;
    }, []);

    const refresh = useCallback(async (signal?: AbortSignal): Promise<boolean> => {
        try {
            const base = await resolveBase(false, signal);
            const next = await requestStats(base, signal);
            if (!next) throw new Error("INVALID_STATS");
            if (signal?.aborted) return false;
            applyStats(next);
            setError(null);
            return true;
        } catch {
            if (signal?.aborted) return false;
            // 读取失败时强制重新解析一次渠道地址：用户可能刚在「设置 → 渠道」里改过 ComfyUI 地址
            baseResolvedAtRef.current = 0;
            try {
                const base = await resolveBase(true, signal);
                const next = await requestStats(base, signal);
                if (!next) throw new Error("INVALID_STATS");
                if (signal?.aborted) return false;
                applyStats(next);
                setError(null);
                return true;
            } catch {
                if (!signal?.aborted) setError("ComfyUI 未连接");
                return false;
            }
        }
    }, [applyStats, resolveBase]);

    useEffect(() => {
        aliveRef.current = true;
        const controller = new AbortController();
        let timer = 0;
        let cancelled = false;
        let inFlight = false;

        const schedule = () => {
            if (cancelled) return;
            window.clearTimeout(timer);
            timer = window.setTimeout(() => { void tick(); }, document.hidden ? HIDDEN_POLL_MS : POLL_MS);
        };
        const tick = async () => {
            if (cancelled || inFlight) { schedule(); return; }
            inFlight = true;
            try {
                await refresh(controller.signal);
            } finally {
                inFlight = false;
                schedule();
            }
        };
        const onVisibilityChange = () => {
            if (document.hidden) return;
            window.clearTimeout(timer);
            void tick();
        };

        document.addEventListener("visibilitychange", onVisibilityChange);
        void tick();
        return () => {
            cancelled = true;
            aliveRef.current = false;
            window.clearTimeout(timer);
            window.clearTimeout(noticeTimerRef.current);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            controller.abort();
        };
    }, [refresh]);

    const runClean = useCallback(async (scope: CleanScope) => {
        if (cleaningRef.current) return;
        cleaningRef.current = true;
        setCleaningScope(scope);
        setNotice(null);
        setMenuOpen(false);
        window.clearTimeout(noticeTimerRef.current);

        const before = statsRef.current;
        let freed = 0;
        let text = "已清理";
        let kind: Notice["kind"] = "ok";
        try {
            const base = baseUrlRef.current;
            const response = await fetch(comfyProxyUrl(base, "/free"), {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(cleanPayload(scope)),
                cache: "no-store",
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            // 卸载模型、GC、释放 CUDA 缓存由 ComfyUI 工作线程异步完成，这里多采样几次等它生效
            for (const gap of CLEAN_SAMPLE_GAPS_MS) {
                await sleep(gap);
                if (!aliveRef.current) return;
                try {
                    const next = await requestStats(base);
                    if (!next) continue;
                    applyStats(next);
                    setError(null);
                    if (before) freed = Math.max(freed, scopeReleasedBytes(scope, before, next));
                } catch {
                    /* 单次采样失败不打断，等下一个采样点 */
                }
            }
            if (!aliveRef.current) return;
            text = cleanNoticeText(scope, before ? freed : 0);
        } catch {
            kind = "error";
            text = "清理失败";
            baseResolvedAtRef.current = 0;
        } finally {
            cleaningRef.current = false;
            if (aliveRef.current) {
                setCleaningScope(null);
                setNotice({ text, kind });
                window.clearTimeout(noticeTimerRef.current);
                noticeTimerRef.current = window.setTimeout(() => {
                    if (aliveRef.current) setNotice(null);
                }, NOTICE_MS);
            }
        }
    }, [applyStats]);

    // 右键菜单打开期间：点击外部或按 Esc 关闭，并把焦点放回按钮
    useEffect(() => {
        if (!menuOpen) return;
        const onPointerDown = (event: PointerEvent) => {
            const target = event.target instanceof Node ? event.target : null;
            if (target && (menuRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
            setMenuOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setMenuOpen(false);
            buttonRef.current?.focus();
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("keydown", onKeyDown, true);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown, true);
            document.removeEventListener("keydown", onKeyDown, true);
        };
    }, [menuOpen]);

    useEffect(() => {
        if (menuOpen) firstItemRef.current?.focus({ preventScroll: true });
    }, [menuOpen]);

    const ramPercent = stats ? percentOf(stats.ram) : 0;
    const vramPercent = stats?.vram ? percentOf(stats.vram) : 0;
    const offline = !stats && Boolean(error);
    const cleaning = cleaningScope !== null;
    const cleanDisabled = cleaning || !stats || Boolean(error);
    const cleanState = cleaning ? "cleaning" : notice ? notice.kind : "idle";
    const cleanLabel = cleaningScope
        ? CLEAN_BUSY_LABEL[cleaningScope]
        : notice
            ? notice.text
            : error && stats
                ? "ComfyUI 未连接"
                : "清理显存和内存";

    return (
        <div className="memory-hud" data-memory-hud="root" data-stale={error && stats ? "true" : undefined} role="group" aria-label="内存与显存监控">
            {stats ? (
                <>
                    <MemoryMeter
                        kind="ram"
                        label="内存"
                        usage={stats.ram}
                        percent={ramPercent}
                        title={`内存：已用 ${formatUsage(stats.ram)}（${ramPercent}%）`}
                    />
                    <span className="memory-hud-divider" aria-hidden="true" />
                    {stats.vram ? (
                        <MemoryMeter
                            kind="vram"
                            label="显存"
                            usage={stats.vram}
                            percent={vramPercent}
                            title={`显存：已用 ${formatUsage(stats.vram)}（${vramPercent}%）${stats.devices.length ? ` · ${stats.devices.join("、")}` : ""}`}
                        />
                    ) : (
                        <span className="memory-hud-note" title="ComfyUI 没有返回显卡显存信息">显存 不可用</span>
                    )}
                </>
            ) : offline ? (
                <span className="memory-hud-offline" title="无法从 ComfyUI 的 /system_stats 读取内存与显存。请确认 ComfyUI 已启动，并在「设置 → 渠道」里配置了正确的 ComfyUI 地址。">
                    <OfflineIcon />
                    ComfyUI 未连接
                </span>
            ) : (
                <span className="memory-hud-note memory-hud-loading">正在读取内存与显存…</span>
            )}
            <span className="memory-hud-actions">
                <button
                    ref={buttonRef}
                    type="button"
                    className="memory-hud-clean"
                    data-state={cleanState}
                    disabled={cleanDisabled}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => { void runClean("all"); }}
                    onContextMenu={(event) => {
                        event.preventDefault();
                        if (cleanDisabled) return;
                        setNotice(null);
                        setMenuOpen(true);
                    }}
                    title="左键：清理显存和内存（卸载模型 + 清空执行缓存 + GC + 释放 CUDA 缓存）；右键：单独清理显存或清理内存。生成进行中时会在当前任务结束后执行"
                >
                    {cleaning ? <SpinnerIcon /> : <SparkIcon />}
                    <span>{cleanLabel}</span>
                    <ChevronIcon />
                </button>
                {menuOpen ? (
                    <div ref={menuRef} className="memory-hud-menu" role="menu" aria-label="单独清理">
                        <div className="memory-hud-menu-title">单独清理</div>
                        <button
                            ref={firstItemRef}
                            type="button"
                            role="menuitem"
                            className="memory-hud-menu-item"
                            data-clean-scope="vram"
                            onClick={() => { void runClean("vram"); }}
                        >
                            <span className="memory-hud-menu-icon" aria-hidden="true"><VramIcon /></span>
                            <span className="memory-hud-menu-text">
                                <b>清理显存</b>
                                <small>卸载已加载的模型，释放显存</small>
                            </span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            className="memory-hud-menu-item"
                            data-clean-scope="ram"
                            onClick={() => { void runClean("ram"); }}
                        >
                            <span className="memory-hud-menu-icon" aria-hidden="true"><RamIcon /></span>
                            <span className="memory-hud-menu-text">
                                <b>清理内存</b>
                                <small>清空执行缓存并回收内存，保留已加载模型</small>
                            </span>
                        </button>
                        <div className="memory-hud-menu-hint">左键点击按钮：同时清理显存和内存</div>
                    </div>
                ) : null}
            </span>
        </div>
    );
}

function MemoryMeter({ kind, label, usage, percent, title }: {
    kind: "ram" | "vram";
    label: string;
    usage: MemoryUsage;
    percent: number;
    title: string;
}) {
    return (
        <div className="memory-hud-meter" data-kind={kind} data-level={memoryLevel(percent)} title={title}>
            <span className="memory-hud-icon" aria-hidden="true">{kind === "ram" ? <RamIcon /> : <VramIcon />}</span>
            <span className="memory-hud-label">{label}</span>
            <span
                className="memory-hud-track"
                role="progressbar"
                aria-label={`${label}占用`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-valuetext={`${percent}%，${formatUsage(usage)}`}
            >
                <span className="memory-hud-fill" style={{ width: `${percent}%` }} />
            </span>
            <span className="memory-hud-value">
                <b className="memory-hud-percent">{percent}%</b>
                <span className="memory-hud-bytes">{formatUsage(usage)}</span>
            </span>
        </div>
    );
}

function RamIcon() {
    return (
        <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.2 4.6h11.6a1 1 0 0 1 1 1v4.8a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1V5.6a1 1 0 0 1 1-1Z" />
            <path d="M4.6 8.6v1.4M8 8.6v1.4M11.4 8.6v1.4M4.6 6.6v.8M8 6.6v.8M11.4 6.6v.8" />
            <path d="M4.4 4.6V3.4M8 4.6V3.4M11.6 4.6V3.4" />
        </svg>
    );
}

function VramIcon() {
    return (
        <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="4.4" y="4.4" width="7.2" height="7.2" rx="1.6" />
            <path d="M6.6 2v2.4M9.4 2v2.4M6.6 11.6V14M9.4 11.6V14M2 6.6h2.4M2 9.4h2.4M11.6 6.6H14M11.6 9.4H14" />
        </svg>
    );
}

function SparkIcon() {
    return (
        <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6.9 2.4 8 5.6l3.2 1.1L8 7.8 6.9 11 5.8 7.8 2.6 6.7 5.8 5.6 6.9 2.4Z" />
            <path d="m12.1 9.4.5 1.6 1.6.5-1.6.5-.5 1.6-.5-1.6-1.6-.5 1.6-.5.5-1.6Z" />
        </svg>
    );
}

function ChevronIcon() {
    return (
        <svg className="memory-hud-caret" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4.2 6.4 3.8 3.6 3.8-3.6" />
        </svg>
    );
}

function SpinnerIcon() {
    return (
        <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.4a5.6 5.6 0 1 1-5.2 3.6" />
        </svg>
    );
}

function OfflineIcon() {
    return (
        <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="5.8" />
            <path d="M8 4.9v3.7M8 11h.01" />
        </svg>
    );
}
