import type { NodeResourceContribution } from "@infinite-canvas/plugin-sdk";
import { telaNode } from "../nodes/tela";

export const telaVideoResource: NodeResourceContribution = {
    resolve: (node) => node.type === telaNode.type && (node.metadata?.storageKey || node.metadata?.content)
        ? { kind: "video", storageKey: node.metadata.storageKey, url: node.metadata.content }
        : null,
};
