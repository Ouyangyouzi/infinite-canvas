import { Image as ImageIcon } from "lucide-react";
import type { CanvasNodeDefinition } from "@infinite-canvas/plugin-sdk";

export const h3ImageTelaNode = {
    type: "h3-image-tela:image-node",
    title: "H3 Image Tela",
    description: "MiniMax H3 Image 文生图与参考图指令编辑。",
    icon: <ImageIcon className="size-4" />,
    defaultSize: { width: 420, height: 280 },
    defaultMetadata: { content: "", status: "idle", imageWorkflow: "auto", model: "H3 Image Tela" },
    minimapColor: "#38bdf8",
    autoOpenPanel: true,
    keepAspectRatio: () => true,
    appearance: (node) => node.metadata?.storageKey || node.metadata?.content
        ? { background: "transparent", border: "normal", bottomGradient: false }
        : { background: "fill", border: "normal", bottomGradient: true },
    useBuiltinPanel: { mode: "image" },
} satisfies CanvasNodeDefinition;
