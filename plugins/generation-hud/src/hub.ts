import type { CanvasSnapshot, PluginCanvas, PluginContext, ReadonlyCanvasNode } from "@infinite-canvas/plugin-sdk";
import {
    formatGenerationDuration,
    mediaKindFromLabel,
    mediaKindOf,
    nodeSubtitle,
    nodeTitle,
    type HistoryEntry,
    type MediaKind,
    type ProjectHistory,
} from "./model";

const STORAGE_KEY = "generation-hud:history:v1";
const COMPLETE_FLASH_MS = 1_200;
const TICK_MS = 250;
const RING_GAP = 8;
const PROGRESS_POLL_MS = 500;

type PersistedHistory = Record<string, ProjectHistory>;

type RuntimeState = {
    kind: MediaKind;
    status: string;
    model?: string;
    startAt?: number;
    durationMs?: number;
    flashUntil?: number;
};

type ActiveCall = {
    kind: MediaKind;
    startedAt: number;
};

type ProgressTracker = {
    taskId: string;
    timer: number;
    controller: AbortController | null;
    closed: boolean;
    percent?: number;
};

const CLOCK_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.25"></circle><path d="M8 4.8v3.45l2.15 1.25"></path></svg>`;

function loadingTaskIds(node: ReadonlyCanvasNode) {
    const tasks = Array.isArray(node.metadata?.tasks) ? node.metadata.tasks : [];
    const ids: string[] = [];
    for (const binding of tasks) {
        const taskId = typeof binding?.taskId === "string" ? binding.taskId : "";
        if (taskId && !ids.includes(taskId)) ids.push(taskId);
    }
    return ids;
}

export async function setupGenerationHud(ctx: PluginContext) {
    let disposed = false;
    let history: PersistedHistory = {};
    try {
        const stored = await ctx.storage.get<PersistedHistory>(STORAGE_KEY);
        if (stored && typeof stored === "object") history = stored;
    } catch {
        history = {};
    }

    let canvas: PluginCanvas | null = null;
    let snapshot: CanvasSnapshot | null = null;
    let unsubscribeCanvas: (() => void) | null = null;
    const runtimes = new Map<string, RuntimeState>();
    const activeCalls = new Map<string, ActiveCall>();
    const trackers = new Map<string, ProgressTracker>();
    let projectId = "";

    let frame = 0;
    let saveTimer = 0;
    let resizeObserver: ResizeObserver | null = null;
    const observedCanvasNodes = new WeakSet<Element>();
    const badges = new Map<string, HTMLElement>();

    const show = (element: HTMLElement) => {
        if (element.style.display === "none") element.style.removeProperty("display");
    };

    function persistHistory() {
        if (saveTimer) window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
            saveTimer = 0;
            if (!disposed) void ctx.storage.set(STORAGE_KEY, history).catch(() => undefined);
        }, 200);
    }

    function closeTracker(tracker: ProgressTracker) {
        tracker.closed = true;
        if (tracker.timer) window.clearTimeout(tracker.timer);
        tracker.timer = 0;
        tracker.controller?.abort();
        tracker.controller = null;
        if (trackers.get(tracker.taskId) === tracker) trackers.delete(tracker.taskId);
    }

    async function pollTracker(tracker: ProgressTracker) {
        if (tracker.closed || disposed) return;
        const controller = new AbortController();
        tracker.controller = controller;
        try {
            const response = await fetch(`/api/models/task/${encodeURIComponent(tracker.taskId)}`, { signal: controller.signal, cache: "no-store" });
            if (response.ok) {
                const snapshot = await response.json() as { progress?: unknown };
                const progress = Number(snapshot.progress);
                if (Number.isFinite(progress) && progress > 0) {
                    const next = Math.min(99, progress);
                    if (tracker.percent === undefined || next > tracker.percent) {
                        tracker.percent = next;
                        scheduleSync();
                    }
                }
            }
        } catch {
            /* 单次轮询失败不影响后续重试 */
        } finally {
            if (tracker.controller === controller) tracker.controller = null;
        }
        if (tracker.closed || disposed) return;
        tracker.timer = window.setTimeout(() => {
            tracker.timer = 0;
            void pollTracker(tracker);
        }, PROGRESS_POLL_MS);
    }

    function ensureTracker(taskId: string) {
        const existing = trackers.get(taskId);
        if (existing && !existing.closed) return existing;
        const tracker: ProgressTracker = {
            taskId,
            timer: 0,
            controller: null,
            closed: false,
            percent: undefined,
        };
        trackers.set(taskId, tracker);
        void pollTracker(tracker);
        return tracker;
    }

    function recordDuration(nodeId: string, entry: HistoryEntry) {
        const entries = history[projectId] ?? (history[projectId] = {});
        entries[nodeId] = entry;
        persistHistory();
    }

    function latestCallStart(kind: MediaKind, now: number) {
        let latest: number | undefined;
        for (const call of activeCalls.values()) {
            if (call.kind !== kind) continue;
            if (now - call.startedAt > 15_000) continue;
            latest = Math.max(latest ?? 0, call.startedAt);
        }
        return latest;
    }

    function reconcile() {
        if (!snapshot || !canvas) return;
        const now = Date.now();
        const currentIds = new Set<string>();
        for (const node of snapshot.nodes) {
            const kind = mediaKindOf(node);
            if (!kind) {
                runtimes.delete(node.id);
                continue;
            }
            currentIds.add(node.id);
            const status = node.metadata?.status || "idle";
            const previous = runtimes.get(node.id);
            const stored = history[projectId]?.[node.id];
            const model = typeof node.metadata?.model === "string" ? node.metadata.model : undefined;
            const next: RuntimeState = {
                kind,
                status,
                model,
                durationMs: stored?.durationMs ?? previous?.durationMs,
                flashUntil: previous?.flashUntil,
            };
            if (status === "loading") {
                if (previous?.status !== "loading" || previous.startAt === undefined) {
                    next.startAt = latestCallStart(kind, now) ?? now;
                    next.flashUntil = undefined;
                } else {
                    next.startAt = previous.startAt;
                }
            } else if (previous?.status === "loading" && previous.startAt !== undefined && status === "success") {
                const durationMs = Math.max(120, now - previous.startAt);
                recordDuration(node.id, {
                    kind,
                    durationMs,
                    completedAt: now,
                    ...(model ? { model } : {}),
                });
                next.durationMs = durationMs;
                next.flashUntil = now + COMPLETE_FLASH_MS;
            } else {
                next.flashUntil = undefined;
            }
            runtimes.set(node.id, next);
        }
        for (const nodeId of [...runtimes.keys()]) {
            if (!currentIds.has(nodeId)) runtimes.delete(nodeId);
        }
    }

    function bindCanvas() {
        if (disposed) return;
        let next: PluginCanvas;
        try {
            next = ctx.canvas();
        } catch {
            // 画布正在切换 / 已离开画布页：ctx.canvas() 会抛 PLUGIN_PROJECT_CHANGED，必须顺手清掉挂在 body 上的悬浮层
            resetCanvasState();
            return;
        }
        if (next.signal.aborted) {
            // 旧会话已结束（切换画布时的过渡态），旧悬浮层不能留到下一个画布
            resetCanvasState();
            return;
        }
        if (canvas !== null && next.projectId !== projectId) {
            // 真正换了画布：先清掉上一个画布的悬浮层、进度环、计时与订阅
            resetCanvasState();
        }
        if (canvas === next && !next.signal.aborted) return;
        unsubscribeCanvas?.();
        unsubscribeCanvas = null;
        canvas = next;
        projectId = next.projectId;
        snapshot = next.getSnapshot();
        unsubscribeCanvas = next.subscribe(() => {
            if (canvas !== next || disposed) return;
            snapshot = next.getSnapshot();
            reconcile();
            scheduleSync();
        });
        next.signal.addEventListener("abort", () => {
            if (canvas !== next) return;
            resetCanvasState();
            scheduleSync();
        }, { once: true });
    }

    function ensureBadge(nodeId: string) {
        let badge = badges.get(nodeId);
        if (badge?.isConnected) return badge;
        badge = document.createElement("div");
        badge.className = "gen-hud-badge";
        badge.dataset.generationHud = "badge";
        badge.dataset.generationHudNode = nodeId;
        badge.innerHTML = `${CLOCK_ICON}<span data-generation-hud-text></span>`;
        document.body.appendChild(badge);
        badges.set(nodeId, badge);
        return badge;
    }

    function removeBadge(nodeId: string) {
        badges.get(nodeId)?.remove();
        badges.delete(nodeId);
    }

    /** 清掉所有挂在 document.body 上的耗时标签与进度环（切换画布/离开画布时调用）。 */
    function clearCanvasOverlays() {
        for (const nodeId of [...badges.keys()]) removeBadge(nodeId);
        badges.clear();
        document.querySelectorAll<HTMLElement>("[data-generation-hud='badge']").forEach((element) => element.remove());
        document.querySelectorAll<HTMLElement>("[data-generation-hud='ring']").forEach((element) => element.remove());
    }

    /** 放弃当前画布绑定：退订、清运行状态、关进度轮询，并移除所有画布悬浮层。 */
    function resetCanvasState() {
        unsubscribeCanvas?.();
        unsubscribeCanvas = null;
        canvas = null;
        snapshot = null;
        projectId = "";
        runtimes.clear();
        activeCalls.clear();
        for (const tracker of [...trackers.values()]) closeTracker(tracker);
        clearCanvasOverlays();
    }

    function placeBadge(badge: HTMLElement, nodeElement: HTMLElement) {
        const rect = nodeElement.getBoundingClientRect();
        badge.dataset.placement = "outside-top";
        badge.style.left = `${Math.round(rect.left)}px`;
        badge.style.top = `${Math.round(rect.top - 28)}px`;
    }

    function ensureRing(nodeElement: HTMLElement) {
        let ring = nodeElement.querySelector<HTMLElement>(":scope > [data-generation-hud='ring']");
        if (ring) return ring;
        ring = document.createElement("div");
        ring.className = "gen-hud-ring";
        ring.dataset.generationHud = "ring";
        ring.innerHTML = `<svg aria-hidden="true"><rect class="gen-hud-track"></rect><rect class="gen-hud-progress" pathLength="100"></rect></svg><div class="gen-hud-percent"><span data-generation-hud-state></span></div>`;
        nodeElement.appendChild(ring);
        return ring;
    }

    function updateRing(nodeElement: HTMLElement, state: "loading" | "complete", percent?: number) {
        const ring = ensureRing(nodeElement);
        show(ring);
        const loading = state === "loading";
        const determinate = loading && typeof percent === "number" && Number.isFinite(percent);
        ring.toggleAttribute("data-loading", loading && !determinate);
        const width = nodeElement.offsetWidth;
        const height = nodeElement.offsetHeight;
        if (width < 2 || height < 2) return;
        const svg = ring.querySelector<SVGSVGElement>("svg");
        const track = ring.querySelector<SVGRectElement>(".gen-hud-track");
        const bar = ring.querySelector<SVGRectElement>(".gen-hud-progress");
        const label = ring.querySelector<HTMLElement>("[data-generation-hud-state]");
        if (!svg || !track || !bar || !label) return;
        const viewBox = `0 0 ${width + RING_GAP * 2} ${height + RING_GAP * 2}`;
        if (svg.getAttribute("viewBox") !== viewBox) svg.setAttribute("viewBox", viewBox);
        for (const rect of [track, bar]) {
            rect.setAttribute("x", String(RING_GAP));
            rect.setAttribute("y", String(RING_GAP));
            rect.setAttribute("width", String(width));
            rect.setAttribute("height", String(height));
            rect.setAttribute("rx", "28");
        }
        if (loading) {
            bar.setAttribute("stroke-dasharray", determinate ? `${Math.max(1, Math.min(99, percent)).toFixed(1)} 100` : "32 68");
            bar.setAttribute("stroke-dashoffset", "0");
        } else {
            bar.setAttribute("stroke-dasharray", "100");
            bar.setAttribute("stroke-dashoffset", "0");
        }
        const text = loading ? (determinate ? `${Math.min(99, Math.round(percent))}%` : "生成中") : "100%";
        if (label.textContent !== text) label.textContent = text;
    }

    function removeRing(nodeElement: HTMLElement) {
        nodeElement.querySelector<HTMLElement>(":scope > [data-generation-hud='ring']")?.remove();
    }

    function syncCanvasNodes(nodesById: Map<string, ReadonlyCanvasNode>, now: number) {
        const referencedTaskIds = new Set<string>();
        const visibleBadgeIds = new Set<string>();
        for (const element of document.querySelectorAll<HTMLElement>("[data-node-id]")) {
            const nodeId = element.dataset.nodeId;
            if (!nodeId) continue;
            const node = nodesById.get(nodeId);
            const runtime = runtimes.get(nodeId);
            if (!node || !runtime || !mediaKindOf(node) || (runtime.status !== "loading" && runtime.status !== "success")) {
                removeBadge(nodeId);
                removeRing(element);
                continue;
            }
            if (resizeObserver && !observedCanvasNodes.has(element)) {
                observedCanvasNodes.add(element);
                resizeObserver.observe(element);
            }
            const loading = runtime.status === "loading";
            let progress: number | undefined;
            if (loading) {
                for (const taskId of loadingTaskIds(node)) {
                    referencedTaskIds.add(taskId);
                    const tracker = ensureTracker(taskId);
                    if (tracker.percent !== undefined) progress = Math.max(progress ?? 0, tracker.percent);
                }
            }
            const elapsedMs = loading ? Math.max(0, now - (runtime.startAt ?? now)) : runtime.durationMs;
            if (elapsedMs === undefined || (!loading && runtime.status !== "success")) {
                removeBadge(nodeId);
            } else {
                const badge = ensureBadge(nodeId);
                placeBadge(badge, element);
                visibleBadgeIds.add(nodeId);
                show(badge);
                badge.toggleAttribute("data-loading", loading);
                const text = formatGenerationDuration(elapsedMs);
                const textNode = badge.querySelector<HTMLElement>("[data-generation-hud-text]");
                if (textNode && textNode.textContent !== text) textNode.textContent = text;
                const label = loading
                    ? `生成中，已用 ${text}${progress !== undefined ? `，进度 ${Math.round(progress)}%` : ""}`
                    : `生成耗时 ${text}`;
                if (badge.getAttribute("aria-label") !== label) badge.setAttribute("aria-label", label);
            }
            const completedFlash = runtime.flashUntil !== undefined && runtime.flashUntil > now;
            if (loading || completedFlash) {
                updateRing(element, loading ? "loading" : "complete", progress);
            } else {
                removeRing(element);
            }
        }
        for (const nodeId of [...badges.keys()]) {
            if (!visibleBadgeIds.has(nodeId)) removeBadge(nodeId);
        }
        for (const tracker of [...trackers.values()]) {
            if (!referencedTaskIds.has(tracker.taskId)) closeTracker(tracker);
        }
    }

    function extractTitle(item: HTMLElement) {
        const spans = [...item.querySelectorAll<HTMLElement>("span")];
        return spans.find((span) => span.classList.contains("font-medium") && span.classList.contains("truncate"))?.textContent?.trim() || "";
    }

    function extractSubtitle(item: HTMLElement) {
        const spans = [...item.querySelectorAll<HTMLElement>("span")];
        return spans.find((span) =>
            span.classList.contains("truncate")
            && !span.classList.contains("font-medium")
            && span.classList.contains("text-xs")
            && span.classList.contains("opacity-50"),
        )?.textContent?.trim() || "";
    }

    function resolveSidebarNodeId(item: HTMLElement, nodes: readonly ReadonlyCanvasNode[], used: Set<string>) {
        const explicit = item.dataset.nodeItemId;
        if (explicit) return explicit;
        const title = extractTitle(item);
        if (!title) return null;
        const subtitle = extractSubtitle(item);
        const candidates = nodes.filter((node) => !used.has(node.id) && nodeTitle(node) === title);
        if (!candidates.length) return null;
        if (subtitle) {
            const matchingSubtitle = candidates.filter((node) => nodeSubtitle(node) === subtitle);
            if (matchingSubtitle.length) return matchingSubtitle[0].id;
        }
        const kind = mediaKindFromLabel(subtitle || title);
        if (kind) {
            const matchingKind = candidates.filter((node) => mediaKindOf(node) === kind);
            if (matchingKind.length) return matchingKind[0].id;
        }
        return candidates[0].id;
    }

    function ensureSidebarTime(item: HTMLElement, grid: boolean) {
        let element = item.querySelector<HTMLElement>("[data-generation-hud='sidebar']");
        if (!element) {
            element = document.createElement("span");
            element.className = "gen-hud-sidebar-time";
            element.dataset.generationHud = "sidebar";
        }
        element.classList.toggle("gen-hud-sidebar-time--grid", grid);
        if (grid) {
            if (element.parentElement !== item) item.appendChild(element);
            return element;
        }
        const mainButton = [...item.querySelectorAll<HTMLElement>(":scope > button")].find((button) => button.classList.contains("flex-1"));
        const textBox = mainButton
            ? [...mainButton.children].find((child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains("min-w-0") && child.classList.contains("flex-1"))
            : undefined;
        if (textBox) {
            if (element.parentElement !== mainButton || element.previousElementSibling !== textBox) textBox.after(element);
        } else if (element.parentElement !== item) {
            item.appendChild(element);
        }
        return element;
    }

    function syncSidebarNodes(nodes: readonly ReadonlyCanvasNode[], now: number) {
        const used = new Set<string>();
        for (const item of document.querySelectorAll<HTMLElement>("[data-node-item]")) {
            const nodeId = resolveSidebarNodeId(item, nodes, used);
            if (nodeId) used.add(nodeId);
            const runtime = nodeId ? runtimes.get(nodeId) : undefined;
            const loading = runtime?.status === "loading";
            let text = "";
            if (runtime && loading) text = formatGenerationDuration(Math.max(0, now - (runtime.startAt ?? now)));
            else if (runtime?.status === "success" && runtime.durationMs !== undefined) text = formatGenerationDuration(runtime.durationMs);
            const existing = item.querySelector<HTMLElement>("[data-generation-hud='sidebar']");
            if (!text) {
                existing?.remove();
                continue;
            }
            const element = ensureSidebarTime(item, item.tagName === "BUTTON");
            element.toggleAttribute("data-loading", loading);
            if (element.textContent !== text) element.textContent = text;
        }
    }

    function syncDom() {
        if (disposed) return;
        bindCanvas();
        if (!snapshot || !canvas) {
            clearCanvasOverlays();
            for (const tracker of [...trackers.values()]) closeTracker(tracker);
            syncSidebarNodes([], Date.now());
            return;
        }
        const now = Date.now();
        const nodes = snapshot.nodes;
        const nodesById = new Map(nodes.map((node) => [node.id, node]));
        syncCanvasNodes(nodesById, now);
        syncSidebarNodes(nodes, now);
    }

    function scheduleSync() {
        if (disposed || frame) return;
        frame = window.requestAnimationFrame(() => {
            frame = 0;
            syncDom();
        });
    }

    const observer = new MutationObserver(() => scheduleSync());
    if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-node-id", "data-node-item", "data-node-item-id"] });
    }
    if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => scheduleSync());
    }

    const offDocument = ctx.on("document.committed", (event) => {
        if (canvas && event.projectId !== canvas.projectId) {
            resetCanvasState();
        }
        try {
            bindCanvas();
            if (canvas) snapshot = canvas.getSnapshot();
        } catch {
            resetCanvasState();
            return;
        }
        reconcile();
        scheduleSync();
    });
    const offResult = ctx.on("result.applied", (event) => {
        if (canvas && event.projectId !== canvas.projectId) return;
        try {
            if (canvas) snapshot = canvas.getSnapshot();
        } catch {
            resetCanvasState();
            return;
        }
        reconcile();
        scheduleSync();
    });
    const offCallStarted = ctx.on("model.call.started", (event) => {
        if (event.kind !== "image" && event.kind !== "video") return;
        activeCalls.set(event.id, { kind: event.kind, startedAt: event.startedAt });
        scheduleSync();
    });
    const offCallFinished = ctx.on("model.call.finished", (event) => {
        activeCalls.delete(event.id);
    });
    const timer = window.setInterval(() => {
        if (disposed) return;
        try {
            bindCanvas();
            if (canvas) snapshot = canvas.getSnapshot();
            reconcile();
            syncDom();
        } catch {
            // 切画布瞬间会话失效属于正常竞态：丢弃旧状态并清掉残留悬浮层，下一轮自动重绑
            resetCanvasState();
        }
    }, TICK_MS);

    bindCanvas();
    reconcile();
    scheduleSync();

    return () => {
        disposed = true;
        window.clearInterval(timer);
        if (frame) window.cancelAnimationFrame(frame);
        if (saveTimer) window.clearTimeout(saveTimer);
        observer.disconnect();
        resizeObserver?.disconnect();
        badges.clear();
        unsubscribeCanvas?.();
        for (const tracker of [...trackers.values()]) closeTracker(tracker);
        offDocument();
        offResult();
        offCallStarted();
        offCallFinished();
        document.querySelectorAll("[data-generation-hud]").forEach((element) => element.remove());
        if (saveTimer) void ctx.storage.set(STORAGE_KEY, history).catch(() => undefined);
    };
}
