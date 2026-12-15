import { Image as ImageIcon } from "lucide-react";
import type { CanvasNodeDefinition } from "@infinite-canvas/plugin-sdk";

export const mossNode = {
    type: "moss:image-node",
    title: "MOSS",
    description: "MOSS-Image 文本生图、Base 文本生图、图片编辑和颜色与深度控制。",
    icon: <ImageIcon className="size-4" />,
    defaultSize: { width: 420, height: 280 },
    defaultMetadata: { content: "", status: "idle", imageWorkflow: "auto" },
    minimapColor: "#34d399",
    autoOpenPanel: true,
    keepAspectRatio: () => true,
    appearance: (node) => node.metadata?.storageKey || node.metadata?.content
        ? { background: "transparent", border: "normal", bottomGradient: false }
        : { background: "fill", border: "normal", bottomGradient: true },
    useBuiltinPanel: { mode: "image" },
} satisfies CanvasNodeDefinition;
