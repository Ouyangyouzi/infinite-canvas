import type { CanvasSnapshot, PluginCanvas, PluginContext, ReadonlyCanvasNode } from "@infinite-canvas/plugin-sdk";
import {
    diffNodeSignatures,
    emptyChanges,
    formatChangeSummary,
    formatElapsed,
    toolLabel,
    type ChangeSummary,
    type ToolStatus,
} from "./model";

const HIGHLIGHT_MS = 2_600;
const PANEL_LINGER_MS = 9_000;
const TICK_MS = 200;

type AgentOperation = {
    id: string;
    name: string;
    label: string;
    status: ToolStatus;
    startedAt: number;
    finishedAt?: number;
    durationMs?: number;
    errorCode?: string;
    changes: ChangeSummary;
};

type NodeHighlight = {
    label: string;
    until: number;
};

const CHECK_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4 6.6 11.3 12.5 4.9"></path></svg>`;
const ERROR_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4.2v4.7M8 11.7h.01"></path></svg>`;
const SPINNER_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5"></circle><path d="M8 3a5 5 0 0 1 4.6 3"></path></svg>`;

export function setupAgentActivity(ctx: PluginContext) {
    let disposed = false;
    let canvas: PluginCanvas | null = null;
    let unsubscribeCanvas: (() => void) | null = null;
    let snapshot: CanvasSnapshot | null = null;
    let projectId = "";
    let lastNodeSignatures = new Map<string, string>();
    let lastConnectionSignatures = new Map<string, string>();
    const operations: AgentOperation[] = [];
    const highlights = new Map<string, NodeHighlight>();
    const observedElements = new WeakSet<Element>();
    let lastFinishedAt = 0;
    let panelDismissed = false;
    let renderedOperations = "";
    let frame = 0;

    function nodeSignature(node: ReadonlyCanvasNode) {
        return JSON.stringify({
            type: node.type,
            title: node.title,
            width: node.width,
            height: node.height,
            position: node.position,
            metadata: node.metadata,
        });
    }

    function connectionSignatures(current: CanvasSnapshot) {
        return new Map(current.connections.map((connection) => [connection.id, `${connection.fromNodeId}>${connection.toNodeId}`]));
    }

    function snapshotSignatures(current: CanvasSnapshot) {
        return {
            nodes: new Map(current.nodes.map((node) => [node.id, nodeSignature(node)])),
            connections: connectionSignatures(current),
        };
    }

    function resetCanvasState() {
        snapshot = null;
        projectId = "";
        lastNodeSignatures = new Map();
        lastConnectionSignatures = new Map();
        operations.length = 0;
        highlights.clear();
        renderedOperations = "";
        for (const element of document.querySelectorAll<HTMLElement>("[data-agent-activity='focus']")) element.remove();
        syncPanel(Date.now());
        scheduleSync();
    }

    function bindCanvas() {
        if (disposed) return;
        if (canvas && !canvas.signal.aborted) return;
        unsubscribeCanvas?.();
        unsubscribeCanvas = null;
        try {
            const next = ctx.canvas();
            canvas = next;
            projectId = next.projectId;
            snapshot = next.getSnapshot();
            const initial = snapshotSignatures(snapshot);
            lastNodeSignatures = initial.nodes;
            lastConnectionSignatures = initial.connections;
            unsubscribeCanvas = next.subscribe(() => {
                if (canvas !== next || disposed) return;
                snapshot = next.getSnapshot();
                scheduleSync();
            });
            next.signal.addEventListener("abort", () => {
                if (canvas !== next) return;
                canvas = null;
                unsubscribeCanvas = null;
                resetCanvasState();
            }, { once: true });
            scheduleSync();
        } catch {
            canvas = null;
            snapshot = null;
        }
    }

    function runningOperation() {
        return [...operations].reverse().find((operation) => operation.status === "running");
    }

    function pushOperation(operation: AgentOperation) {
        operations.push(operation);
        if (operations.length > 6) operations.splice(0, operations.length - 6);
        lastFinishedAt = 0;
    }

    function highlightNode(nodeId: string, label: string, now: number) {
        const previous = highlights.get(nodeId);
        if (previous && previous.label.includes("新增") && label.includes("修改")) return;
        highlights.set(nodeId, { label, until: now + HIGHLIGHT_MS });
    }

    function handleAgentChanges(current: CanvasSnapshot, source: string, removedNodeIds?: readonly string[]) {
        const now = Date.now();
        const nextSignatures = snapshotSignatures(current);
        const nodeDiff = diffNodeSignatures(lastNodeSignatures, nextSignatures.nodes);
        let connectionChanges = 0;
        for (const [id, signature] of nextSignatures.connections) {
            if (lastConnectionSignatures.get(id) !== signature) connectionChanges += 1;
        }
        for (const id of lastConnectionSignatures.keys()) {
            if (!nextSignatures.connections.has(id)) connectionChanges += 1;
        }
        lastNodeSignatures = nextSignatures.nodes;
        lastConnectionSignatures = nextSignatures.connections;
        if (source !== "agent") return;
        const removed = new Set([...nodeDiff.removed, ...(removedNodeIds ?? [])]);
        if (!nodeDiff.added.length && !nodeDiff.updated.length && !removed.size && !connectionChanges) return;
        let operation = runningOperation();
        if (!operation) {
            const startedAt = now;
            operation = {
                id: `commit-${current.revision}-${now}`,
                name: "canvas_apply_ops",
                label: toolLabel("canvas_apply_ops"),
                status: "success",
                startedAt,
                finishedAt: startedAt,
                durationMs: 0,
                changes: emptyChanges(),
            };
            pushOperation(operation);
            lastFinishedAt = startedAt;
        }
        operation.changes.added += nodeDiff.added.length;
        operation.changes.updated += nodeDiff.updated.length;
        operation.changes.removed += removed.size;
        operation.changes.connections += connectionChanges;
        for (const nodeId of nodeDiff.added) highlightNode(nodeId, "Agent 新增", now);
        for (const nodeId of nodeDiff.updated) highlightNode(nodeId, "Agent 修改", now);
        panelDismissed = false;
        scheduleSync();
    }

    function ensurePanel() {
        let panel = document.querySelector<HTMLElement>("[data-agent-activity='panel']");
        if (panel) return panel;
        panel = document.createElement("section");
        panel.className = "agent-activity-panel";
        panel.dataset.agentActivity = "panel";
        panel.dataset.visible = "false";
        panel.setAttribute("role", "status");
        panel.setAttribute("aria-live", "polite");
        panel.setAttribute("aria-label", "Agent 操作状态");
        panel.innerHTML = `
            <div class="agent-activity-header">
                <span class="agent-activity-orb" aria-hidden="true"></span>
                <div class="agent-activity-heading">
                    <strong data-agent-activity-title>Agent 操作</strong>
                    <span data-agent-activity-summary></span>
                </div>
                <button type="button" class="agent-activity-close" data-agent-activity-close aria-label="关闭 Agent 操作记录">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7"></path></svg>
                </button>
            </div>
            <div class="agent-activity-list" data-agent-activity-list></div>
        `;
        panel.querySelector<HTMLButtonElement>("[data-agent-activity-close]")?.addEventListener("click", () => {
            panelDismissed = true;
            panel!.dataset.visible = "false";
        });
        document.body.appendChild(panel);
        return panel;
    }

    function statusIcon(status: ToolStatus) {
        if (status === "success") return CHECK_ICON;
        if (status === "error" || status === "cancelled") return ERROR_ICON;
        return SPINNER_ICON;
    }

    function operationSignature() {
        return JSON.stringify(operations.map((operation) => [
            operation.id,
            operation.status,
            operation.name,
            operation.changes,
            operation.finishedAt,
            operation.durationMs,
        ]));
    }

    function renderOperationList(panel: HTMLElement) {
        const signature = operationSignature();
        if (signature === renderedOperations) return;
        renderedOperations = signature;
        const list = panel.querySelector<HTMLElement>("[data-agent-activity-list]");
        if (!list) return;
        list.replaceChildren(...operations.slice(-5).map((operation) => {
            const item = document.createElement("div");
            item.className = "agent-activity-item";
            item.dataset.status = operation.status;
            item.dataset.operationId = operation.id;
            const icon = document.createElement("span");
            icon.className = "agent-activity-state";
            icon.innerHTML = statusIcon(operation.status);
            const copy = document.createElement("div");
            copy.className = "agent-activity-copy";
            const name = document.createElement("span");
            name.className = "agent-activity-name";
            name.textContent = operation.label;
            const detail = document.createElement("span");
            detail.className = "agent-activity-detail";
            detail.dataset.agentActivityDetail = "";
            copy.append(name, detail);
            item.append(icon, copy);
            return item;
        }));
    }

    function operationDetail(operation: AgentOperation, now: number) {
        const durationMs = operation.status === "running" ? now - operation.startedAt : operation.durationMs ?? 0;
        const changeText = formatChangeSummary(operation.changes);
        if (operation.status === "running") return `正在执行${changeText ? ` · ${changeText}` : ""} · ${formatElapsed(durationMs)}`;
        if (operation.status === "error") return `执行失败${changeText ? ` · ${changeText}` : ""} · ${formatElapsed(durationMs)}`;
        if (operation.status === "cancelled") return `已取消 · ${formatElapsed(durationMs)}`;
        return `${changeText ? `${changeText} · ` : ""}${formatElapsed(durationMs)}`;
    }

    function syncPanel(now: number) {
        if (disposed || !document.body) return;
        const running = runningOperation();
        const recent = operations.length > 0 && (running || (lastFinishedAt > 0 && now - lastFinishedAt < PANEL_LINGER_MS));
        const visible = Boolean(canvas && !canvas.signal.aborted) && !panelDismissed && recent;
        const panel = ensurePanel();
        panel.dataset.visible = visible ? "true" : "false";
        if (!visible) return;
        renderOperationList(panel);
        const title = panel.querySelector<HTMLElement>("[data-agent-activity-title]");
        const summary = panel.querySelector<HTMLElement>("[data-agent-activity-summary]");
        if (title) title.textContent = running ? "Agent 正在操作" : operations.some((operation) => operation.status === "error") ? "Agent 操作提示" : "Agent 操作完成";
        if (summary) summary.textContent = running
            ? running.label
            : operations.at(-1)?.status === "error"
                ? `${operations.at(-1)?.label}失败`
                : `已完成 ${operations.length} 项操作`;
        for (const item of panel.querySelectorAll<HTMLElement>("[data-operation-id]")) {
            const operation = operations.find((candidate) => candidate.id === item.dataset.operationId);
            const detail = item.querySelector<HTMLElement>("[data-agent-activity-detail]");
            if (operation && detail) detail.textContent = operationDetail(operation, now);
        }
    }

    function ensureFocus(nodeElement: HTMLElement) {
        let focus = nodeElement.querySelector<HTMLElement>(":scope > [data-agent-activity='focus']");
        if (focus) return focus;
        focus = document.createElement("div");
        focus.className = "agent-activity-focus";
        focus.dataset.agentActivity = "focus";
        const label = document.createElement("span");
        label.className = "agent-activity-focus-label";
        label.dataset.agentActivityLabel = "";
        focus.appendChild(label);
        nodeElement.appendChild(focus);
        return focus;
    }

    function syncHighlights(now: number) {
        for (const [nodeId, highlight] of highlights) {
            if (highlight.until <= now) highlights.delete(nodeId);
        }
        for (const element of document.querySelectorAll<HTMLElement>("[data-node-id]")) {
            const nodeId = element.dataset.nodeId;
            const highlight = nodeId ? highlights.get(nodeId) : undefined;
            const existing = element.querySelector<HTMLElement>(":scope > [data-agent-activity='focus']");
            if (!highlight) {
                existing?.remove();
                continue;
            }
            if (!observedElements.has(element)) observedElements.add(element);
            const focus = ensureFocus(element);
            const label = focus.querySelector<HTMLElement>("[data-agent-activity-label]");
            if (label && label.textContent !== highlight.label) label.textContent = highlight.label;
        }
    }

    function syncDom() {
        if (disposed) return;
        bindCanvas();
        const now = Date.now();
        syncHighlights(now);
        syncPanel(now);
    }

    function scheduleSync() {
        if (disposed || frame) return;
        frame = window.requestAnimationFrame(() => {
            frame = 0;
            syncDom();
        });
    }

    const offDocument = ctx.on("document.committed", (event) => {
        bindCanvas();
        if (!canvas || event.projectId !== canvas.projectId) return;
        const current = canvas.getSnapshot();
        snapshot = current;
        handleAgentChanges(current, event.source.kind, event.removedNodeIds);
        scheduleSync();
    });
    const offSelection = ctx.on("selection.changed", (event) => {
        if (event.source.kind !== "agent" || !canvas || event.projectId !== canvas.projectId) return;
        const now = Date.now();
        for (const nodeId of event.selection.nodeIds) {
            if (!highlights.has(nodeId)) highlightNode(nodeId, "Agent 选中", now);
        }
        scheduleSync();
    });
    const offStarted = ctx.on("agent.tool.started", (event) => {
        bindCanvas();
        if (!canvas || (event.projectId && event.projectId !== canvas.projectId)) return;
        panelDismissed = false;
        const operation: AgentOperation = {
            id: event.id,
            name: event.name,
            label: toolLabel(event.name),
            status: "running",
            startedAt: event.startedAt,
            changes: emptyChanges(),
        };
        operations.push(operation);
        if (operations.length > 6) operations.splice(0, operations.length - 6);
        lastFinishedAt = 0;
        scheduleSync();
    });
    const offFinished = ctx.on("agent.tool.finished", (event) => {
        if (!canvas || (event.projectId && event.projectId !== canvas.projectId)) return;
        const operation = operations.find((item) => item.id === event.id);
        if (operation) {
            operation.status = event.status;
            operation.finishedAt = event.finishedAt;
            operation.durationMs = event.durationMs;
            operation.errorCode = event.errorCode;
        }
        lastFinishedAt = Date.now();
        scheduleSync();
    });
    const observer = new MutationObserver(() => scheduleSync());
    if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-node-id"] });
    }
    const timer = window.setInterval(() => {
        bindCanvas();
        syncDom();
    }, TICK_MS);

    bindCanvas();
    scheduleSync();

    return () => {
        disposed = true;
        window.clearInterval(timer);
        if (frame) window.cancelAnimationFrame(frame);
        observer.disconnect();
        unsubscribeCanvas?.();
        offDocument();
        offSelection();
        offStarted();
        offFinished();
        document.querySelectorAll("[data-agent-activity]").forEach((element) => element.remove());
    };
}
