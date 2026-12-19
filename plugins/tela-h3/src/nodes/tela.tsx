import { Video } from "lucide-react";
import type { CanvasNodeDefinition } from "@infinite-canvas/plugin-sdk";

export const telaNode = {
    type: "tela-h3:video-node",
    title: "Tela-H3",
    description: "文生视频、首尾帧图生视频、参考生视频，支持一采与二采放大",
    icon: <Video className="size-4" />,
    defaultSize: { width: 420, height: 236 },
    defaultMetadata: { content: "", status: "idle", videoPass: "first", size: "1280x736", vquality: "720" },
    minimapColor: "#f97316",
    autoOpenPanel: true,
    keepAspectRatio: () => true,
    appearance: (node) => node.metadata?.storageKey || node.metadata?.content
        ? { background: "transparent", border: "normal", bottomGradient: false }
        : { background: "fill", border: "normal", bottomGradient: true },
    useBuiltinPanel: { mode: "video" },
} satisfies CanvasNodeDefinition;
