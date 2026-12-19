export type ToolStatus = "running" | "success" | "error" | "cancelled";

export type ChangeSummary = {
    added: number;
    updated: number;
    removed: number;
    connections: number;
};

const TOOL_LABELS: Record<string, string> = {
    canvas_get_state: "读取画布状态",
    canvas_get_nodes: "读取节点信息",
    canvas_list_models: "查看可用模型",
    canvas_apply_ops: "修改画布",
    canvas_list_references: "读取参考内容",
    canvas_insert_media: "插入素材",
    canvas_view_image: "查看图片",
    canvas_create_text_nodes: "创建文本节点",
    canvas_create_generation_flow: "创建生成流程",
    generation_get_status: "查询生成状态",
    prompts_search: "搜索提示词",
    assets_list: "读取素材列表",
    assets_add: "添加素材",
};

export function toolLabel(name: string) {
    if (TOOL_LABELS[name]) return TOOL_LABELS[name];
    if (name.startsWith("plugin_")) return "调用插件工具";
    if (name.includes("canvas")) return "操作画布";
    return "执行 Agent 操作";
}

export function formatElapsed(durationMs: number) {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return "0.0s";
    if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;
    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function emptyChanges(): ChangeSummary {
    return { added: 0, updated: 0, removed: 0, connections: 0 };
}

export function diffNodeSignatures(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>) {
    const added: string[] = [];
    const updated: string[] = [];
    const removed: string[] = [];
    for (const [id, signature] of after) {
        if (!before.has(id)) added.push(id);
        else if (before.get(id) !== signature) updated.push(id);
    }
    for (const id of before.keys()) {
        if (!after.has(id)) removed.push(id);
    }
    return { added, updated, removed };
}

export function formatChangeSummary(changes: ChangeSummary) {
    const parts: string[] = [];
    if (changes.added) parts.push(`新增 ${changes.added}`);
    if (changes.updated) parts.push(`修改 ${changes.updated}`);
    if (changes.removed) parts.push(`删除 ${changes.removed}`);
    if (changes.connections) parts.push(`连线 ${changes.connections}`);
    return parts.join(" · ");
}
