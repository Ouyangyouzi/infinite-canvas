import type { ReadonlyCanvasNode } from "@infinite-canvas/plugin-sdk";

export type MediaKind = "image" | "video";

export type HistoryEntry = {
    kind: MediaKind;
    durationMs: number;
    completedAt: number;
    model?: string;
};

export type ProjectHistory = Record<string, HistoryEntry>;

const TYPE_TITLES: Record<string, string> = {
    image: "图片",
    video: "视频",
    audio: "音频",
    text: "文本",
    group: "分组",
    "moss:image-node": "MOSS",
    "tela-h3:video-node": "Tela-H3",
};

export function mediaKindOf(node: Pick<ReadonlyCanvasNode, "type" | "metadata">): MediaKind | undefined {
    const mimeType = String(node.metadata?.mimeType || "").toLowerCase();
    if (mimeType.startsWith("image/")) return "image";
    if (mimeType.startsWith("video/")) return "video";
    const mediaKind = node.metadata?.mediaKind;
    if (mediaKind === "image" || mediaKind === "video") return mediaKind;
    const type = node.type.toLowerCase();
    if (type === "image" || type.endsWith(":image-node") || type.includes("moss") || type.includes("image")) return "image";
    if (type === "video" || type.endsWith(":video-node") || type.includes("tela") || type.includes("video")) return "video";
    return undefined;
}

export function nodeTitle(node: Pick<ReadonlyCanvasNode, "type" | "title">) {
    return node.title || TYPE_TITLES[node.type] || node.type;
}

export function nodeSubtitle(node: Pick<ReadonlyCanvasNode, "type" | "metadata">) {
    if (node.type === "text") return node.metadata?.content || node.metadata?.prompt || "";
    return TYPE_TITLES[node.type] || node.type;
}

export function mediaKindFromLabel(label: string): MediaKind | undefined {
    if (label === "图片" || label === "MOSS") return "image";
    if (label === "视频" || label === "Tela-H3") return "video";
    return undefined;
}

export function formatGenerationDuration(durationMs: number) {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return "0.0s";
    if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;
    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

